#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod asus;
mod ble;
mod board;
mod controllers;
mod follow;
mod hue;
mod music;
mod openrgb;
mod pc;
mod player;
mod screen;
mod setup;
mod sound;
mod strip;
mod tray;
mod update;
mod watch;

use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::ErrorKind,
    path::PathBuf,
    sync::{atomic::Ordering, mpsc::Sender, Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Webview, WindowEvent};

pub type Rgb = [u8; 3];

/// Some or all of a light's state. A light reports only the active one of its color fields.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Update {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub on: Option<bool>,
    /// 1 to 254.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub brightness: Option<u8>,
    /// White temperature for Hue bulbs. Lower is colder.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mirek: Option<u16>,
    /// CIE 1931 chromaticity for Hue bulbs, each axis scaled to 0..=65535.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub xy: Option<[u16; 2]>,
    /// Color for LED strips.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rgb: Option<[u8; 3]>,
    /// Colors from one end to the other, for lights with single LEDs. Replaces `rgb`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub colors: Option<Vec<[u8; 3]>>,
    /// 0 means no effect.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effect: Option<u8>,
    /// 1 to 254.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub speed: Option<u8>,
    /// How long a Hue bulb takes to get there, in tenths of a second.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fade: Option<u16>,
}

/// How a light handles effects that Glowdesk plays, measured on the light itself.
#[derive(Debug, Serialize)]
pub struct Abilities {
    /// Milliseconds between changes that the light keeps up with.
    interval: u32,
    /// The light fades between colors by itself.
    fades: bool,
}

/// What a light can do, and its state if it reports one.
#[derive(Debug, Serialize)]
pub struct Connected {
    /// `None` when the light has no name of its own.
    pub name: Option<String>,
    pub light: Update,
    pub mirek_range: [u16; 2],
    /// Which list of effect names applies.
    pub modes: &'static str,
    pub effects: Vec<u8>,
    /// How many colors the light can show at once.
    pub points: u8,
    /// What the user has to count for effects to fit: "leds", "zones" or nothing.
    pub counts: &'static str,
}

pub enum Event {
    Changed(Update),
    Disconnected,
}

enum Light {
    Hue(hue::Bulb),
    Strip(strip::Strip),
    Pc(pc::Part),
}

#[derive(Default)]
struct Lights(Mutex<HashMap<String, Arc<Light>>>);

impl Lights {
    fn get(&self, id: &str) -> Result<Arc<Light>, String> {
        self.0
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or("The light is not connected.".into())
    }
}

impl Light {
    fn write(&self, update: &Update) -> windows::core::Result<()> {
        match self {
            Light::Hue(bulb) => bulb.write(update),
            Light::Strip(strip) => strip.write(update),
            Light::Pc(part) => part.write(update),
        }
    }

    fn stream(&self, update: &Update) -> windows::core::Result<()> {
        match self {
            Light::Hue(bulb) => bulb.write(update),
            Light::Strip(strip) => strip.stream(update),
            Light::Pc(part) => part.write(update),
        }
    }
}

#[derive(Default)]
struct Saving(Mutex<()>);

/// What keeps changing a light.
enum Running {
    Effect(player::Player),
    Follow(follow::Follow),
}

impl Running {
    fn stop(self) {
        match self {
            Running::Effect(player) => player.stop(),
            Running::Follow(follow) => follow.stop(),
        }
    }
}

#[derive(Default)]
struct Players(Mutex<HashMap<String, Running>>);

impl Players {
    fn stop(&self, id: &str) {
        let player = self.0.lock().unwrap().remove(id);
        if let Some(player) = player {
            player.stop();
        }
    }
}

#[derive(Clone, Serialize)]
struct Changed {
    id: String,
    light: Update,
}

fn text(error: windows::core::Error) -> String {
    error.message()
}

// `async` keeps the blocking Bluetooth calls off the UI thread.

/// Emits a `found` event for every device nearby, and again when it learns more about one.
#[tauri::command(async)]
fn scan(app: AppHandle) -> Result<(), String> {
    ble::nearby(|found| {
        let _ = app.emit("found", found);
    })
    .map_err(text)
}

/// Hue bulbs already paired with this computer.
#[tauri::command(async)]
fn paired() -> Result<Vec<hue::Paired>, String> {
    hue::paired().map_err(text)
}

/// Lights in or plugged into this computer. Does not change them.
#[tauri::command(async)]
fn pc_lights() -> Vec<pc::Found> {
    pc::list()
}

#[tauri::command(async)]
fn pair(id: String, lights: State<Lights>, players: State<Players>) -> Result<(), String> {
    players.stop(&id);
    lights.0.lock().unwrap().remove(&id);
    hue::pair(ble::parse_id(&id)?)
}

#[tauri::command(async)]
fn remove(
    id: String,
    kind: ble::Kind,
    lights: State<Lights>,
    players: State<Players>,
) -> Result<(), String> {
    players.stop(&id);
    lights.0.lock().unwrap().remove(&id);
    match kind {
        ble::Kind::Hue => hue::unpair(ble::parse_id(&id)?).map_err(text),
        ble::Kind::Strip | ble::Kind::Pc => Ok(()),
    }
}

/// Returns `None` when a Hue bulb has to be paired again, or a strip has an unknown controller.
#[tauri::command(async)]
fn connect(
    id: String,
    kind: ble::Kind,
    app: AppHandle,
    lights: State<Lights>,
    players: State<Players>,
) -> Result<Option<Connected>, String> {
    players.stop(&id);
    lights.0.lock().unwrap().remove(&id);
    let event_id = id.clone();
    let on_event = move |event| {
        let id = event_id.clone();
        let _ = match event {
            Event::Changed(light) => app.emit("light", Changed { id, light }),
            Event::Disconnected => app.emit("disconnected", id),
        };
    };
    let (light, connected) = match kind {
        ble::Kind::Hue => {
            let Some(bulb) = hue::Bulb::connect(ble::parse_id(&id)?, on_event).map_err(text)?
            else {
                return Ok(None);
            };
            let connected = bulb.describe().map_err(text)?;
            (Light::Hue(bulb), connected)
        }
        ble::Kind::Strip => {
            let address = ble::parse_id(&id)?;
            let Some(strip) = strip::Strip::connect(address, on_event).map_err(text)? else {
                return Ok(None);
            };
            let connected = strip.describe();
            (Light::Strip(strip), connected)
        }
        ble::Kind::Pc => {
            let part = pc::Part::connect(&id, on_event).map_err(text)?;
            let connected = part.describe();
            (Light::Pc(part), connected)
        }
    };
    lights.0.lock().unwrap().insert(id, Arc::new(light));
    Ok(Some(connected))
}

#[tauri::command(async)]
fn set_light(
    id: String,
    update: Update,
    lights: State<Lights>,
    players: State<Players>,
) -> Result<(), String> {
    players.stop(&id);
    lights.get(&id)?.write(&update).map_err(text)
}

/// How many LEDs hang on each connector of a motherboard, or how many zones SteelSeries gear has.
#[tauri::command(async)]
fn set_leds(id: String, leds: usize, lights: State<Lights>) -> Result<(), String> {
    if let Light::Pc(part) = &*lights.get(&id)? {
        part.leds.store(leds, Ordering::Relaxed);
    }
    Ok(())
}

/// Measures the light. It has to be on, and it may flicker for a second.
#[tauri::command(async)]
fn check(
    id: String,
    brightness: u8,
    lights: State<Lights>,
    players: State<Players>,
) -> Result<Abilities, String> {
    players.stop(&id);
    match &*lights.get(&id)? {
        Light::Hue(bulb) => bulb.check(),
        Light::Strip(strip) => strip.check(brightness.max(1)),
        Light::Pc(part) => Ok(part.abilities()),
    }
    .map_err(text)
}

/// Plays the frames, or adds them to the ones that are waiting. Asks for more with a `refill` event.
/// Runs here because Windows slows down timers in a hidden window.
#[tauri::command(async)]
fn play(
    id: String,
    frames: Vec<player::Frame>,
    append: bool,
    app: AppHandle,
    lights: State<Lights>,
    players: State<Players>,
) -> Result<(), String> {
    let light = lights.get(&id)?;
    let mut players = players.0.lock().unwrap();
    let mut list = frames;
    if let Some(Running::Effect(player)) = players.get(&id) {
        match player.send(player::Frames { list, append }) {
            Ok(()) => return Ok(()),
            Err(unused) => list = unused,
        }
    }
    if append {
        // The effect was stopped while these were on the way.
        return Ok(());
    }
    if let Some(old) = players.remove(&id) {
        old.stop();
    }
    let write = streamer(light, app.clone(), id.clone());
    let event_id = id.clone();
    let refill = move || {
        let _ = app.emit("refill", &event_id);
    };
    let player = player::Player::start(list, write, refill);
    players.insert(id, Running::Effect(player));
    Ok(())
}

/// Sends changes to a light. When one fails, the interface reconnects the light and starts again.
fn streamer(light: Arc<Light>, app: AppHandle, id: String) -> impl FnMut(&Update) -> bool + Send {
    move |update| {
        let written = light.stream(update).is_ok();
        if !written {
            let _ = app.emit("disconnected", &id);
        }
        written
    }
}

#[derive(Clone, Serialize)]
struct Following {
    id: String,
    #[serde(flatten)]
    shown: follow::Shown,
}

/// Lets the light follow the music or the screen until something else changes it. Emits `following`
/// with the present colors while the window is open.
#[tauri::command(async)]
fn follow(
    id: String,
    options: follow::Options,
    app: AppHandle,
    lights: State<Lights>,
    players: State<Players>,
) -> Result<(), String> {
    let light = lights.get(&id)?;
    let mut players = players.0.lock().unwrap();
    if let Some(Running::Follow(follow)) = players.get(&id) {
        if follow.tune(&options) {
            return Ok(());
        }
    }
    if let Some(old) = players.remove(&id) {
        old.stop();
    }
    let leds = match &*light {
        Light::Hue(_) => None,
        Light::Strip(_) => Some(1),
        Light::Pc(part) => Some(part.describe().points as usize),
    };
    let write = streamer(light, app.clone(), id.clone());
    let event_id = id.clone();
    let show = move |shown| {
        if self::shown(&app) {
            let id = event_id.clone();
            let _ = app.emit_to("main", "following", Following { id, shown });
        }
    };
    let follow = follow::Follow::start(options, leds, write, show);
    players.insert(id, Running::Follow(follow));
    Ok(())
}

#[tauri::command(async)]
fn monitors() -> Result<Vec<screen::Monitor>, String> {
    screen::monitors().map_err(text)
}

#[derive(Default)]
struct Watching(Mutex<Option<Sender<()>>>);

/// Emits `seen` when Windows is locked or unlocked, and when one of the programs opens or closes.
#[tauri::command(async)]
fn watch_computer(on: bool, apps: Vec<String>, app: AppHandle, watching: State<Watching>) {
    *watching.0.lock().unwrap() = on.then(|| {
        watch::start(apps, move |seen| {
            let _ = app.emit_to("main", "seen", seen);
        })
    });
}

/// The file names of the programs that have a window right now.
#[tauri::command(async)]
fn open_apps() -> Vec<String> {
    watch::apps()
}

#[derive(Default)]
struct Link(Mutex<Option<String>>);

/// The shared effect that Glowdesk was opened with. Returns it once.
#[tauri::command]
fn opened_link(link: State<Link>) -> Option<String> {
    link.0.lock().unwrap().take()
}

/// Stores the name in the bulb, so other apps see it too.
#[tauri::command(async)]
fn rename_bulb(id: String, name: String, lights: State<Lights>) -> Result<(), String> {
    match &*lights.get(&id)? {
        Light::Hue(bulb) => bulb.rename(&name).map_err(text),
        _ => Err("This light cannot store a name.".into()),
    }
}

fn data_file(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(folder.join("glowdesk.json"))
}

/// The lights, scenes and effects saved by the interface, or `None` on the first run.
#[tauri::command(async)]
fn load(app: AppHandle) -> Result<Option<String>, String> {
    match fs::read_to_string(data_file(&app)?) {
        Ok(json) => Ok(Some(json)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command(async)]
fn save(json: String, app: AppHandle, saving: State<Saving>) -> Result<(), String> {
    let _one_at_a_time = saving.0.lock().unwrap();
    let file = data_file(&app)?;
    // Renaming replaces the file in one step, so a crash cannot leave half of it.
    let new = file.with_extension("new");
    fs::create_dir_all(file.parent().unwrap())
        .and_then(|_| fs::write(&new, json))
        .and_then(|_| fs::rename(&new, &file))
        .map_err(|error| format!("Could not save your changes: {error}"))
}

/// One of the settings that the interface saved.
fn setting(app: &AppHandle, name: &str) -> bool {
    let saved: serde_json::Value = data_file(app)
        .ok()
        .and_then(|file| fs::read(file).ok())
        .and_then(|json| serde_json::from_slice(&json).ok())
        .unwrap_or_default();
    saved["settings"][name] == true
}

#[derive(Default)]
struct Hearing(Mutex<Option<sound::Ear>>);

/// Starts or stops listening for claps. Emits `level`, `claps` and `deaf`.
#[tauri::command(async)]
fn listen(
    on: bool,
    microphone: String,
    sensitivity: u8,
    gap: u32,
    app: AppHandle,
    hearing: State<Hearing>,
) {
    let mut ear = hearing.0.lock().unwrap();
    ear.take_if(|ear| ear.microphone != microphone);
    match (&*ear, on) {
        (Some(ear), true) => ear.tune(sensitivity, gap),
        (None, true) => {
            *ear = Some(sound::Ear::start(
                microphone,
                sensitivity,
                gap,
                move |heard| {
                    let _ = match heard {
                        // Only the settings show it, and nobody sees them in a hidden window.
                        sound::Heard::Level(_) if !shown(&app) => return,
                        sound::Heard::Level(level) => app.emit_to("main", "level", level),
                        sound::Heard::Claps(claps) => app.emit_to("main", "claps", claps),
                        sound::Heard::Failed => app.emit_to("main", "deaf", ()),
                    };
                },
            ))
        }
        (_, false) => *ear = None,
    }
}

#[tauri::command(async)]
fn microphones() -> Result<Vec<sound::Microphone>, String> {
    sound::microphones().map_err(text)
}

#[derive(Serialize)]
struct About {
    version: &'static str,
    /// This copy knows where to look for new versions.
    updates: bool,
    autostart: bool,
}

#[tauri::command(async)]
fn about() -> About {
    About {
        version: setup::version(),
        updates: update::supported(),
        autostart: setup::starts_with_windows(),
    }
}

#[tauri::command(async)]
fn start_with_windows(on: bool) -> Result<(), String> {
    setup::start_with_windows(on)
}

#[derive(Default)]
struct Newest(Mutex<Option<update::Release>>);

#[tauri::command(async)]
fn check_update(newest: State<Newest>) -> Result<Option<update::Release>, String> {
    let found = update::check().map_err(text)?;
    *newest.0.lock().unwrap() = found.clone();
    Ok(found)
}

#[tauri::command(async)]
fn install_update(newest: State<Newest>) -> Result<(), String> {
    let release = newest.0.lock().unwrap().clone();
    update::install(&release.ok_or("There is no update to install.")?).map_err(text)
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn open_window(app: AppHandle) {
    show(&app);
}

fn shown(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .is_some_and(|window| window.is_visible().unwrap_or(true))
}

/// Lets the page rest or wakes it up. WebView2 does not notice a hidden window and keeps drawing.
fn wake_page(app: &AppHandle, awake: bool) {
    if let Some(window) = app.get_webview_window("main") {
        let page: &Webview = window.as_ref();
        let _ = if awake { page.show() } else { page.hide() };
    }
}

fn show(app: &AppHandle) {
    wake_page(app, true);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn main() {
    let Some(context) = setup::run(tauri::generate_context!()) else {
        return;
    };
    if setup::has("--quit") && !setup::running() {
        return;
    }
    setup::settle();
    tauri::Builder::default()
        // A second copy would fight the first one for the lights.
        .plugin(tauri_plugin_single_instance::init(|app, arguments, _| {
            if let Some(link) = setup::link(&arguments) {
                show(app);
                *app.state::<Link>().0.lock().unwrap() = Some(link);
                let _ = app.emit_to("main", "link", ());
            } else if arguments.iter().any(|argument| argument == "--quit") {
                app.exit(0)
            } else {
                show(app)
            }
        }))
        .manage(Lights::default())
        .manage(Players::default())
        .manage(Saving::default())
        .manage(Hearing::default())
        .manage(Newest::default())
        .manage(Watching::default())
        .manage(Link(Mutex::new(setup::link(
            &std::env::args().collect::<Vec<_>>(),
        ))))
        .setup(|app| {
            tray::create(app.handle())?;
            let linked = app.state::<Link>().0.lock().unwrap().is_some();
            if setting(app.handle(), "startHidden") && !linked {
                wake_page(app.handle(), false);
            } else {
                show(app.handle());
            }
            Ok(())
        })
        // Lights drop the connection when the app exits, so closing the window keeps it running.
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if window.label() == "main" && setting(window.app_handle(), "closeQuits") {
                    window.app_handle().exit(0);
                } else {
                    let _ = window.hide();
                    if window.label() == "main" {
                        wake_page(window.app_handle(), false);
                    }
                }
            }
            // Minimizing and restoring count as a change of size.
            WindowEvent::Resized(_)
                if window.label() == "main" && window.is_visible().unwrap_or(true) =>
            {
                wake_page(window.app_handle(), !window.is_minimized().unwrap_or(false))
            }
            WindowEvent::Focused(false) if window.label() == tray::MENU => tray::hide(window),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            scan,
            paired,
            pc_lights,
            pair,
            remove,
            connect,
            set_light,
            set_leds,
            microphones,
            check,
            play,
            follow,
            monitors,
            watch_computer,
            open_apps,
            opened_link,
            rename_bulb,
            load,
            save,
            listen,
            about,
            start_with_windows,
            check_update,
            install_update,
            open_window,
            tray::fit_menu,
            quit
        ])
        .build(context)
        .expect("failed to start Glowdesk")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // Dropping the lights gives the ones in this computer back to their own effects.
                for (_, player) in app.state::<Players>().0.lock().unwrap().drain() {
                    player.stop();
                }
                let lights = app.state::<Lights>();
                let mut lights = lights.0.lock().unwrap();
                if setting(app, "offOnQuit") {
                    let off = Update {
                        on: Some(false),
                        ..Default::default()
                    };
                    for light in lights.values() {
                        let _ = light.write(&off);
                    }
                }
                lights.clear();
            }
        });
}
