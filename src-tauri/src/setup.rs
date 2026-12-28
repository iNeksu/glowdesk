//! Installs and removes Glowdesk. `GlowdeskSetup.exe` is the program itself under another name:
//! started like that, it copies itself to `%LOCALAPPDATA%\Programs\Glowdesk`, makes the shortcuts
//! and adds Glowdesk to the installed apps in Windows. It needs no administrator rights.
//!
//! `--uninstall` takes it all back, and `--silent` does either without a window. `--open` starts
//! Glowdesk afterwards.

use serde::Serialize;
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::OnceLock,
    thread::sleep,
    time::{Duration, Instant},
};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};
use windows::{
    core::{w, Interface, HSTRING, PCWSTR},
    Win32::{
        Foundation::CloseHandle,
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            },
            Registry::{
                RegDeleteKeyValueW, RegDeleteTreeW, RegGetValueW, RegSetKeyValueW,
                HKEY_CURRENT_USER, REG_DWORD, REG_SZ, RRF_RT_REG_SZ,
            },
            Threading::{OpenMutexW, SYNCHRONIZATION_SYNCHRONIZE},
        },
        UI::Shell::{
            FOLDERID_Desktop, IShellLinkW, SHGetKnownFolderPath, ShellLink, KF_FLAG_DEFAULT,
        },
    },
};

const UNINSTALL: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Glowdesk");
const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
/// The single instance plugin holds this while Glowdesk runs.
const RUNNING: PCWSTR = w!("io.github.glowdesk-sim");
/// How links to shared effects start. Matches share.ts.
const LINK: &str = "glowdesk:";
const LINKS: PCWSTR = w!("Software\\Classes\\glowdesk");
const DATA: &str = "io.github.glowdesk";

type Result<T> = std::result::Result<T, String>;

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// The version in package.json, which the installer and the updates go by.
pub fn version() -> &'static str {
    static VERSION: OnceLock<String> = OnceLock::new();
    VERSION.get_or_init(|| {
        let package: serde_json::Value =
            serde_json::from_str(include_str!("../../package.json")).unwrap_or_default();
        package["version"].as_str().unwrap_or("0.0.0").into()
    })
}

/// The shared effect in the arguments, if Windows started Glowdesk for a link.
pub fn link(arguments: &[String]) -> Option<String> {
    let first = arguments.get(1)?;
    first.starts_with(LINK).then(|| first.clone())
}

pub fn has(argument: &str) -> bool {
    // A web page decides what is in a link, so nothing in it may count as an argument.
    let arguments: Vec<_> = env::args().collect();
    link(&arguments).is_none() && arguments.iter().any(|given| given == argument)
}

fn folder(variable: &str) -> PathBuf {
    env::var_os(variable).map_or_else(env::temp_dir, PathBuf::from)
}

fn installed_exe() -> PathBuf {
    folder("LOCALAPPDATA").join("Programs\\Glowdesk\\Glowdesk.exe")
}

fn start_menu() -> PathBuf {
    folder("APPDATA").join("Microsoft\\Windows\\Start Menu\\Programs\\Glowdesk.lnk")
}

fn desktop() -> Option<PathBuf> {
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_Desktop, KF_FLAG_DEFAULT, None).ok()?;
        let folder = path.to_string().ok();
        CoTaskMemFree(Some(path.0 as *const _));
        Some(PathBuf::from(folder?).join("Glowdesk.lnk"))
    }
}

/// The installer window keeps its files apart from the ones of a running Glowdesk.
fn window_files() -> PathBuf {
    env::temp_dir().join("GlowdeskSetup")
}

fn same(a: &Path, b: &Path) -> bool {
    a.to_string_lossy()
        .eq_ignore_ascii_case(&b.to_string_lossy())
}

/// Browsers name a second download "GlowdeskSetup (1).exe".
fn is_installer(exe: &Path) -> bool {
    exe.file_stem().is_some_and(|name| {
        name.to_string_lossy()
            .to_lowercase()
            .starts_with("glowdesksetup")
    })
}

pub fn running() -> bool {
    unsafe {
        OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, false, RUNNING)
            .map(|mutex| CloseHandle(mutex))
            .is_ok()
    }
}

/// Asks a running Glowdesk to quit, so it can let go of the lights, and waits for it.
fn quit_running() -> Result<()> {
    if !running() {
        return Ok(());
    }
    let me = env::current_exe().map_err(text)?;
    Command::new(me).arg("--quit").spawn().map_err(text)?;
    let start = Instant::now();
    while running() {
        if start.elapsed() > Duration::from_secs(15) {
            return Err("Glowdesk is still open. Quit it from its tray icon and try again.".into());
        }
        sleep(Duration::from_millis(100));
    }
    Ok(())
}

/// Windows holds the file of a program for a moment after it ends.
fn patiently(mut action: impl FnMut() -> io::Result<()>) -> Result<()> {
    let start = Instant::now();
    loop {
        match action() {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(text(error)),
            Err(_) if start.elapsed() < Duration::from_secs(8) => sleep(Duration::from_millis(200)),
            result => return result.map_err(text),
        }
    }
}

fn shortcut(at: &Path, exe: &Path) -> windows::core::Result<()> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(exe))?;
        link.SetIconLocation(&HSTRING::from(exe), 0)?;
        link.cast::<IPersistFile>()?.Save(&HSTRING::from(at), true)
    }
}

fn set_text(key: PCWSTR, name: PCWSTR, value: &str) -> Result<()> {
    let value = HSTRING::from(value);
    let size = (value.len() as u32 + 1) * 2;
    let data = Some(value.as_ptr().cast());
    unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, key, name, REG_SZ.0, data, size) }
        .ok()
        .map_err(text)
}

/// Lets links to shared effects open Glowdesk.
fn register_links(exe: &Path) -> Result<()> {
    let command = w!("Software\\Classes\\glowdesk\\shell\\open\\command");
    set_text(LINKS, PCWSTR::null(), "URL:Glowdesk effect")?;
    set_text(LINKS, w!("URL Protocol"), "")?;
    set_text(
        command,
        PCWSTR::null(),
        &format!("\"{}\" \"%1\"", exe.display()),
    )
}

/// The entry in the installed apps.
fn register(exe: &Path) -> Result<()> {
    let path = exe.display();
    set_text(UNINSTALL, w!("DisplayName"), "Glowdesk")?;
    set_text(UNINSTALL, w!("DisplayVersion"), version())?;
    set_text(UNINSTALL, w!("DisplayIcon"), &path.to_string())?;
    set_text(UNINSTALL, w!("Publisher"), "Glowdesk")?;
    set_text(
        UNINSTALL,
        w!("UninstallString"),
        &format!("\"{path}\" --uninstall"),
    )?;
    set_text(
        UNINSTALL,
        w!("QuietUninstallString"),
        &format!("\"{path}\" --uninstall --silent"),
    )?;
    let kilobytes = fs::metadata(exe).map_or(0, |file| (file.len() / 1024) as u32);
    for (name, value) in [
        (w!("EstimatedSize"), kilobytes),
        (w!("NoModify"), 1),
        (w!("NoRepair"), 1),
    ] {
        let data = Some((&raw const value).cast());
        let _ =
            unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, UNINSTALL, name, REG_DWORD.0, data, 4) };
    }
    Ok(())
}

fn started_with_windows() -> Option<String> {
    let mut value = [0u16; 1024];
    let mut size = size_of_val(&value) as u32;
    unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            RUN,
            w!("Glowdesk"),
            RRF_RT_REG_SZ,
            None,
            Some(value.as_mut_ptr().cast()),
            Some(&mut size),
        )
    }
    .ok()
    .ok()?;
    Some(
        String::from_utf16_lossy(&value)
            .trim_end_matches('\0')
            .into(),
    )
}

pub fn starts_with_windows() -> bool {
    started_with_windows().is_some()
}

fn set_autostart(exe: &Path, on: bool) -> Result<()> {
    if on {
        return set_text(RUN, w!("Glowdesk"), &format!("\"{}\"", exe.display()));
    }
    if starts_with_windows() {
        unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, w!("Glowdesk")) }
            .ok()
            .map_err(text)?;
    }
    Ok(())
}

pub fn start_with_windows(on: bool) -> Result<()> {
    set_autostart(&env::current_exe().map_err(text)?, on)
}

fn install(on_desktop: Option<bool>, autostart: Option<bool>) -> Result<()> {
    let (me, exe) = (env::current_exe().map_err(text)?, installed_exe());
    quit_running()?;
    fs::create_dir_all(exe.parent().unwrap()).map_err(text)?;
    // Writing the bytes drops the "downloaded" mark, which would make Windows ask at every start.
    let new = exe.with_extension("new");
    fs::write(&new, fs::read(me).map_err(text)?).map_err(text)?;
    patiently(|| fs::rename(&new, &exe))?;
    shortcut(&start_menu(), &exe).map_err(text)?;
    if on_desktop == Some(true) {
        if let Some(at) = desktop() {
            shortcut(&at, &exe).map_err(text)?;
        }
    }
    register(&exe)?;
    register_links(&exe)?;
    autostart.map_or(Ok(()), |on| set_autostart(&exe, on))
}

fn uninstall(data_too: bool) -> Result<()> {
    let exe = installed_exe();
    quit_running()?;
    if exe.exists() {
        patiently(|| fs::remove_file(&exe))?;
    }
    let _ = fs::remove_file(exe.with_extension("new"));
    // Fails when someone keeps other files there, which is fine.
    let _ = fs::remove_dir(exe.parent().unwrap());
    for link in [Some(start_menu()), desktop()].into_iter().flatten() {
        let _ = fs::remove_file(link);
    }
    let path = exe.to_string_lossy().to_lowercase();
    if started_with_windows().is_some_and(|command| command.to_lowercase().contains(&path)) {
        set_autostart(&exe, false)?;
    }
    for key in [UNINSTALL, LINKS] {
        let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, key) };
    }
    if data_too {
        for data in [
            folder("APPDATA").join(DATA),
            folder("LOCALAPPDATA").join(DATA),
        ] {
            if data.exists() {
                patiently(|| fs::remove_dir_all(&data))?;
            }
        }
    }
    Ok(())
}

#[derive(Serialize)]
struct About {
    uninstall: bool,
    version: &'static str,
    /// The version gets replaced.
    installed: bool,
    autostart: bool,
    folder: String,
}

#[tauri::command]
fn setup_info() -> About {
    let exe = installed_exe();
    About {
        uninstall: has("--uninstall"),
        version: version(),
        installed: exe.exists(),
        autostart: !exe.exists() || starts_with_windows(),
        folder: exe.parent().unwrap().display().to_string(),
    }
}

#[tauri::command(async)]
fn setup_install(desktop: bool, autostart: bool) -> Result<()> {
    install(Some(desktop), Some(autostart))
}

#[tauri::command(async)]
fn setup_uninstall(data: bool) -> Result<()> {
    uninstall(data)
}

#[tauri::command]
fn setup_open(app: AppHandle) -> Result<()> {
    Command::new(installed_exe()).spawn().map_err(text)?;
    app.exit(0);
    Ok(())
}

/// Installs or removes Glowdesk if this copy was started for that. Otherwise gives the context back.
pub fn run(mut context: tauri::Context) -> Option<tauri::Context> {
    let Ok(me) = env::current_exe() else {
        return Some(context);
    };
    let removing = has("--uninstall");
    if has("--quit") || !(removing || is_installer(&me)) {
        return Some(context);
    }
    if removing && same(&me, &installed_exe()) {
        // A program cannot delete its own file while it runs, so a copy does it.
        let copy = env::temp_dir().join("Glowdesk-uninstall.exe");
        let started = fs::copy(&me, &copy)
            .and_then(|_| Command::new(&copy).args(env::args().skip(1)).spawn());
        if started.is_ok() {
            return None;
        }
    }
    if has("--silent") {
        let done = if removing {
            uninstall(false)
        } else {
            install(None, None)
        };
        if done.is_err() {
            std::process::exit(1);
        }
        if has("--open") {
            let _ = Command::new(installed_exe()).spawn();
        }
        return None;
    }
    context.config_mut().app.windows.clear();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            setup_info,
            setup_install,
            setup_uninstall,
            setup_open
        ])
        .setup(|app| {
            WebviewWindowBuilder::new(app, "setup", WebviewUrl::default())
                .title("Glowdesk Setup")
                .data_directory(window_files())
                .inner_size(420.0, 520.0)
                .resizable(false)
                .maximizable(false)
                .decorations(false)
                .center()
                .build()?;
            Ok(())
        })
        .run(context)
        .expect("failed to open the installer");
    None
}

/// Cleans up after the installer when the installed copy starts.
pub fn settle() {
    if env::current_exe().is_ok_and(|me| same(&me, &installed_exe())) {
        let _ = fs::remove_dir_all(window_files());
        let _ = fs::remove_file(env::temp_dir().join("Glowdesk-uninstall.exe"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_link_only_where_windows_puts_it() {
        let arguments = |list: &[&str]| list.iter().map(|a| a.to_string()).collect::<Vec<_>>();
        let opened = arguments(&["Glowdesk.exe", "glowdesk:effect/abc", "--uninstall"]);
        assert_eq!(link(&opened).as_deref(), Some("glowdesk:effect/abc"));
        assert_eq!(
            link(&arguments(&["Glowdesk.exe", "--quit", "glowdesk:x"])),
            None
        );
        assert_eq!(link(&arguments(&["Glowdesk.exe"])), None);
    }

    #[test]
    fn knows_the_installer_by_its_name() {
        for name in ["GlowdeskSetup.exe", "C:\\x\\glowdesksetup (2).exe"] {
            assert!(is_installer(Path::new(name)), "{name}");
        }
        for name in ["Glowdesk.exe", "C:\\GlowdeskSetup\\glowdesk.exe"] {
            assert!(!is_installer(Path::new(name)), "{name}");
        }
        assert_ne!(version(), "0.0.0");
    }
}
