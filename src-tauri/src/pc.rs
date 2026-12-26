//! Lights in or plugged into this computer: Gigabyte and ASUS motherboards, anything with Windows
//! Dynamic Lighting, SteelSeries gear, and what OpenRGB controls.

use crate::{
    asus::{self, Asus},
    ble::fail,
    board::{self, blend, stretch, Board, Rgb, USUAL_LEDS},
    openrgb::{self, OpenRgb},
    Abilities, Connected, Event, Update,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    ffi::c_void,
    fs::{File, OpenOptions},
    io::{Read, Write},
    net::TcpStream,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, RecvTimeoutError, Sender},
        Mutex,
    },
    thread,
    time::Duration,
};
use windows::{
    core::{Result, PCWSTR},
    Win32::{
        Devices::{
            DeviceAndDriverInstallation::{
                CM_Get_Device_Interface_ListW, CM_Get_Device_Interface_List_SizeW,
                CM_GET_DEVICE_INTERFACE_LIST_PRESENT, CR_SUCCESS,
            },
            HumanInterfaceDevice::*,
        },
        Foundation::HANDLE,
    },
};

/// The id of everything that SteelSeries GG controls, because it does not tell its devices apart.
const STEELSERIES: &str = "steelseries";

#[derive(Debug, Serialize)]
pub struct Found {
    pub id: String,
    pub name: String,
}

/// Colors that make up one frame on lights with single LEDs.
const POINTS: u8 = 24;

enum Device {
    Gigabyte(Board),
    Asus(Asus),
    Lamps(Lamps),
    SteelSeries(SteelSeries),
    OpenRgb(OpenRgb),
}

pub struct Part {
    device: Device,
    /// Changes arrive in pieces, but the devices only take a finished color.
    current: Mutex<Update>,
    /// LEDs on each connector of a motherboard, or zones on SteelSeries gear.
    pub leds: AtomicUsize,
}

impl Part {
    /// Changes nothing on the device until the first `write`.
    pub fn connect(id: &str, on_event: impl Fn(Event) + Send + 'static) -> Result<Self> {
        let device = if id == STEELSERIES {
            Device::SteelSeries(SteelSeries::connect(on_event)?)
        } else if id.starts_with(openrgb::PREFIX) {
            Device::OpenRgb(OpenRgb::connect(id, on_event)?)
        } else {
            // The id comes from a saved file, so do not open just any path.
            let paths = paths();
            if !paths.iter().any(|path| path == id) {
                return Err(fail("The device is not plugged in."));
            }
            match board::find(&paths) {
                Some((board, commands)) if board == id => Device::Gigabyte(Board::open(&commands)?),
                _ if asus::find(&paths).iter().any(|path| path == id) => {
                    Device::Asus(Asus::open(id)?)
                }
                _ => {
                    let mut lamps =
                        Lamps::open(id)?.ok_or_else(|| fail("The device has no lights."))?;
                    lamps.find_places();
                    Device::Lamps(lamps)
                }
            }
        };
        let leds = match device {
            Device::SteelSeries(_) => USUAL_ZONES,
            _ => USUAL_LEDS,
        };
        Ok(Self {
            device,
            current: Mutex::default(),
            leds: AtomicUsize::new(leds),
        })
    }

    pub fn describe(&self) -> Connected {
        Connected {
            name: None,
            light: Update::default(),
            mirek_range: [153, 500],
            modes: "",
            effects: vec![],
            points: match self.device {
                Device::Lamps(ref lamps) if lamps.places.is_empty() => 1,
                _ => POINTS,
            },
            counts: match self.device {
                Device::Gigabyte(_) | Device::Asus(_) => "leds",
                Device::SteelSeries(_) => "zones",
                _ => "",
            },
        }
    }

    pub fn abilities(&self) -> Abilities {
        Abilities {
            interval: match &self.device {
                Device::Lamps(lamps) => {
                    // Each packet of single colors takes about 2 milliseconds.
                    let packets = lamps.places.len().div_ceil(lamps.slots.len().max(1)) as u32;
                    lamps.interval.div_ceil(1000).max(33).max(packets * 3)
                }
                _ => 50,
            },
            fades: false,
        }
    }

    pub fn write(&self, update: &Update) -> Result<()> {
        let mut current = self.current.lock().unwrap();
        current.on = update.on.or(current.on);
        current.brightness = update.brightness.or(current.brightness);
        if update.rgb.is_some() || update.colors.is_some() {
            current.rgb = update.rgb;
            current.colors = update.colors.clone();
        }
        let colors = colors(&current);
        let leds = self.leds.load(Ordering::Relaxed);
        match &self.device {
            Device::Gigabyte(board) => board.show(&colors, leds),
            Device::Asus(board) => board.show(&colors, leds),
            Device::Lamps(lamps) => lamps.show(&colors),
            Device::SteelSeries(engine) => engine.show(&colors, leds),
            Device::OpenRgb(device) => device.show(&colors),
        }
    }
}

/// The finished colors, at least one, with brightness and the switch worked in.
fn colors(current: &Update) -> Vec<Rgb> {
    let brightness = match current.on {
        Some(false) => 0,
        _ => current.brightness.unwrap_or(254).min(254) as u32,
    };
    let one = [current.rgb.unwrap_or([255; 3])];
    let all = current.colors.as_deref().filter(|all| !all.is_empty());
    all.unwrap_or(&one)
        .iter()
        .map(|rgb| rgb.map(|level| (level as u32 * brightness / 254) as u8))
        .collect()
}

pub fn list() -> Vec<Found> {
    let paths = paths();
    let mut boards = asus::find(&paths);
    boards.extend(board::find(&paths).map(|(id, _)| id));
    // Some boards also have Dynamic Lighting, and OpenRGB may control the same devices.
    let mut taken: Vec<_> = boards.iter().filter_map(|path| device_of(path)).collect();
    let mut found: Vec<_> = boards
        .into_iter()
        .map(|id| Found {
            id,
            name: "Motherboard".into(),
        })
        .collect();
    for path in &paths {
        if device_of(path).is_some_and(|device| taken.contains(&device)) {
            continue;
        }
        if let Ok(Some(lamps)) = Lamps::open(path) {
            found.push(Found {
                id: path.clone(),
                name: lamps.name(),
            });
        }
    }
    taken.extend(found.iter().filter_map(|found| device_of(&found.id)));
    let plugged_in = paths
        .iter()
        .any(|path| path.to_ascii_uppercase().contains("VID_1038"));
    if plugged_in && address().is_ok_and(|address| TcpStream::connect(address).is_ok()) {
        found.push(Found {
            id: STEELSERIES.into(),
            name: "SteelSeries".into(),
        });
        taken.push("VID_1038".into());
    }
    for controller in openrgb::list() {
        let location = controller.location.to_ascii_uppercase();
        if !taken.iter().any(|device| location.contains(device)) {
            found.push(Found {
                id: controller.id(),
                name: controller.name,
            });
        }
    }
    found
}

/// The maker and product of a HID path, such as VID_048D&PID_5711.
pub fn device_of(path: &str) -> Option<String> {
    let path = path.to_ascii_uppercase();
    let at = path.find("VID_")?;
    path.get(at..at + 17).map(str::to_owned)
}

pub struct Usage {
    pub page: u16,
    pub usage: u16,
    /// Bytes in a report to the device.
    pub output: usize,
}

/// What the maker says a HID path is for.
pub fn usage_of(path: &str) -> Option<Usage> {
    let file = OpenOptions::new().access_mode(0).open(path).ok()?;
    let (_, caps) = describe(&file).ok()?;
    Some(Usage {
        page: caps.UsagePage,
        usage: caps.Usage,
        output: caps.OutputReportByteLength as usize,
    })
}

/// Every HID device that is plugged in.
fn paths() -> Vec<String> {
    let mut length = 0;
    let mut list = Vec::new();
    unsafe {
        let class = HidD_GetHidGuid();
        let present = CM_GET_DEVICE_INTERFACE_LIST_PRESENT;
        if CM_Get_Device_Interface_List_SizeW(&mut length, &class, PCWSTR::null(), present)
            == CR_SUCCESS
        {
            list.resize(length as usize, 0);
            if CM_Get_Device_Interface_ListW(&class, PCWSTR::null(), &mut list, present)
                != CR_SUCCESS
            {
                list.clear();
            }
        }
    }
    list.split(|&unit| unit == 0)
        .filter(|path| !path.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}

// Usages from the "Lighting And Illumination" page of the HID usage tables.
const LIGHTING: u16 = 0x59;
const LAMP_ARRAY: u16 = 0x01;
const LAMP_COUNT: u16 = 0x03;
const ARRAY_KIND: u16 = 0x07;
const MIN_INTERVAL: u16 = 0x08;
const LAMP_ID: u16 = 0x21;
/// Where a lamp is, in micrometers: sideways, down and in depth.
const POSITIONS: [u16; 3] = [0x23, 0x24, 0x25];
const INTENSITY_LEVELS: u16 = 0x2b;
const RED: u16 = 0x51;
const GREEN: u16 = 0x52;
const BLUE: u16 = 0x53;
const INTENSITY: u16 = 0x54;
const FLAGS: u16 = 0x55;
const FIRST_LAMP: u16 = 0x61;
const LAST_LAMP: u16 = 0x62;
const AUTONOMOUS: u16 = 0x71;

const CHASSIS: u32 = 7;

struct Descriptor(PHIDP_PREPARSED_DATA);

impl Drop for Descriptor {
    fn drop(&mut self) {
        unsafe {
            let _ = HidD_FreePreparsedData(self.0);
        }
    }
}

struct Field {
    usage: u16,
    report: u8,
    collection: u16,
    /// The number of the field in the device, which tells several with the same usage apart.
    index: u16,
    /// More than one when the device packs several values into the field.
    values: u16,
}

/// A device with Dynamic Lighting. Windows' own class for these works only while the app's window is
/// in front, so this talks to the device itself.
struct Lamps {
    file: File,
    descriptor: Descriptor,
    fields: Vec<Field>,
    report_length: usize,
    count: u32,
    kind: u32,
    intensity: u32,
    /// Microseconds.
    interval: u32,
    /// Where each lamp is along the device, from 0 to 1. Empty when they only take one color.
    places: Vec<f32>,
    /// Fields for the lamp's number, red, green, blue and intensity, for each lamp in a packet.
    slots: Vec<[u16; 5]>,
}

impl Lamps {
    /// Returns `None` for a device without Dynamic Lighting.
    fn open(path: &str) -> Result<Option<Self>> {
        // Windows keeps keyboards and mice to itself, but it lets anyone ask what a device is.
        let (descriptor, caps) = describe(&OpenOptions::new().access_mode(0).open(path)?)?;
        if (caps.UsagePage, caps.Usage) != (LIGHTING, LAMP_ARRAY) {
            return Ok(None);
        }
        let file = OpenOptions::new().read(true).write(true).open(path)?;
        let mut length = caps.NumberFeatureValueCaps;
        let mut values = vec![HIDP_VALUE_CAPS::default(); length as usize];
        unsafe {
            HidP_GetValueCaps(HidP_Feature, values.as_mut_ptr(), &mut length, descriptor.0).ok()?
        };
        let fields = values
            .iter()
            .filter(|value| value.UsagePage == LIGHTING)
            .map(|value| Field {
                // The first member of a range is also where a single usage is stored.
                usage: unsafe { value.Anonymous.NotRange.Usage },
                report: value.ReportID,
                collection: value.LinkCollection,
                index: unsafe { value.Anonymous.NotRange.DataIndex },
                values: value.ReportCount,
            })
            .collect();
        let mut lamps = Self {
            file,
            descriptor,
            fields,
            report_length: caps.FeatureReportByteLength as usize,
            count: 0,
            kind: 0,
            intensity: 1,
            interval: 0,
            places: vec![],
            slots: vec![],
        };
        let about = lamps.get(lamps.report_with(LAMP_COUNT)?)?;
        lamps.count = lamps.value(&about, LAMP_COUNT)?;
        lamps.kind = lamps.value(&about, ARRAY_KIND).unwrap_or_default();
        lamps.interval = lamps.value(&about, MIN_INTERVAL).unwrap_or_default();
        lamps.intensity = lamps.intensity_levels().unwrap_or(1).max(1);
        Ok((lamps.count > 0).then_some(lamps))
    }

    fn name(&self) -> String {
        let mut text = [0u16; 126];
        let size = size_of_val(&text) as u32;
        let known =
            unsafe { HidD_GetProductString(handle(&self.file), text.as_mut_ptr().cast(), size) };
        let text = String::from_utf16_lossy(&text);
        let name = text.split('\0').next().unwrap_or_default().trim();
        match name.strip_suffix("Device").unwrap_or(name).trim() {
            short if self.kind == CHASSIS => format!("{short} case lights").trim().into(),
            "" => "Lights".into(),
            _ if !known => "Lights".into(),
            _ => name.into(),
        }
    }

    fn report_with(&self, usage: u16) -> Result<u8> {
        self.fields
            .iter()
            .find(|field| field.usage == usage)
            .map(|field| field.report)
            .ok_or_else(|| fail("The device does not follow the lighting standard."))
    }

    fn get(&self, report: u8) -> Result<Vec<u8>> {
        let mut bytes = vec![0; self.report_length];
        bytes[0] = report;
        let (data, size) = (bytes.as_mut_ptr().cast(), bytes.len() as u32);
        if unsafe { HidD_GetFeature(handle(&self.file), data, size) } {
            Ok(bytes)
        } else {
            Err(windows::core::Error::from_win32())
        }
    }

    fn value(&self, report: &[u8], usage: u16) -> Result<u32> {
        let mut value = 0;
        unsafe {
            HidP_GetUsageValue(
                HidP_Feature,
                LIGHTING,
                None,
                usage,
                &mut value,
                self.descriptor.0,
                report,
            )
            .ok()?
        };
        Ok(value)
    }

    fn set(&self, report: u8, values: &[(u16, u32)]) -> Result<()> {
        let mut bytes = vec![0; self.report_length];
        bytes[0] = report;
        for &(usage, value) in values {
            let field = self
                .fields
                .iter()
                .find(|field| field.report == report && field.usage == usage)
                .ok_or_else(|| fail("The device does not follow the lighting standard."))?;
            unsafe {
                HidP_SetUsageValue(
                    HidP_Feature,
                    LIGHTING,
                    Some(field.collection),
                    usage,
                    value,
                    self.descriptor.0,
                    &mut bytes,
                )
                .ok()?
            };
        }
        self.send(&bytes)
    }

    /// The reports that ask for a lamp and tell about it.
    fn question(&self) -> Result<(u8, u8)> {
        let answer = self.report_with(INTENSITY_LEVELS)?;
        let changes = |report| {
            self.fields
                .iter()
                .any(|field| field.report == report && field.usage == RED)
        };
        self.fields
            .iter()
            .find(|f| f.usage == LAMP_ID && f.report != answer && !changes(f.report))
            .map(|ask| (ask.report, answer))
            .ok_or_else(|| fail("The device does not describe its lamps."))
    }

    /// Many devices have a single level, which means that the color alone sets the brightness.
    fn intensity_levels(&self) -> Result<u32> {
        let (ask, answer) = self.question()?;
        self.set(ask, &[(LAMP_ID, 0)])?;
        self.value(&self.get(answer)?, INTENSITY_LEVELS)
    }

    /// Prepares for a color per lamp. Without it, all lamps share one.
    fn find_places(&mut self) {
        self.slots = slots(&self.fields);
        if self.count > 1 && !self.slots.is_empty() {
            let positions = self.positions().unwrap_or_default();
            self.places = places(&positions, self.count as usize);
        }
    }

    fn positions(&self) -> Result<Vec<[u32; 3]>> {
        let (ask, answer) = self.question()?;
        (0..self.count)
            .map(|lamp| {
                self.set(ask, &[(LAMP_ID, lamp)])?;
                let about = self.get(answer)?;
                let [x, y, z] = POSITIONS.map(|axis| self.value(&about, axis));
                Ok([x?, y?, z?])
            })
            .collect()
    }

    fn show(&self, colors: &[Rgb]) -> Result<()> {
        // Sent every time, because Windows can take the device back.
        self.set(self.report_with(AUTONOMOUS)?, &[(AUTONOMOUS, 0)])?;
        if colors.len() > 1 && !self.places.is_empty() {
            return self.show_each(colors);
        }
        let [red, green, blue] = colors[0].map(u32::from);
        self.set(
            self.report_with(FIRST_LAMP)?,
            &[
                (FLAGS, 1),
                (FIRST_LAMP, 0),
                (LAST_LAMP, self.count - 1),
                (RED, red),
                (GREEN, green),
                (BLUE, blue),
                (INTENSITY, self.intensity),
            ],
        )
    }

    fn show_each(&self, colors: &[Rgb]) -> Result<()> {
        let report = several_lamps(&self.fields).unwrap_or_default();
        let field = |usage| {
            self.fields
                .iter()
                .find(|f| f.report == report && f.usage == usage)
                .map(|f| f.index)
        };
        let end = (colors.len() - 1) as f32;
        let packets = self.places.chunks(self.slots.len());
        let last = packets.len() - 1;
        for (packet, places) in packets.enumerate() {
            // The last packet makes all the colors show at once.
            let mut values = vec![
                (field(LAMP_COUNT), places.len() as u32),
                (field(FLAGS), (packet == last) as u32),
            ];
            for (index, (place, slot)) in places.iter().zip(&self.slots).enumerate() {
                let lamp = (packet * self.slots.len() + index) as u32;
                let [red, green, blue] = blend(colors, place * end).map(u32::from);
                let look = [lamp, red, green, blue, self.intensity];
                values.extend(slot.iter().map(|&at| Some(at)).zip(look));
            }
            let mut data: Vec<_> = values
                .into_iter()
                .filter_map(|(index, value)| {
                    Some(HIDP_DATA {
                        DataIndex: index?,
                        Reserved: 0,
                        Anonymous: HIDP_DATA_0 { RawValue: value },
                    })
                })
                .collect();
            let mut bytes = vec![0; self.report_length];
            bytes[0] = report;
            let mut length = data.len() as u32;
            unsafe {
                HidP_SetData(
                    HidP_Feature,
                    data.as_mut_ptr(),
                    &mut length,
                    self.descriptor.0,
                    &mut bytes,
                )
                .ok()?;
            }
            self.send(&bytes)?;
        }
        Ok(())
    }

    fn send(&self, bytes: &[u8]) -> Result<()> {
        let (data, size) = (bytes.as_ptr().cast::<c_void>(), bytes.len() as u32);
        if unsafe { HidD_SetFeature(handle(&self.file), data, size) } {
            Ok(())
        } else {
            Err(windows::core::Error::from_win32())
        }
    }
}

/// The report that gives several lamps a color each.
fn several_lamps(fields: &[Field]) -> Option<u8> {
    let has = |report, usage| {
        fields
            .iter()
            .any(|field| field.report == report && field.usage == usage)
    };
    fields
        .iter()
        .find(|field| field.usage == RED && has(field.report, LAMP_ID))
        .map(|field| field.report)
}

/// Empty when the device has no such report.
/// Skips devices that pack all lamps into one field.
fn slots(fields: &[Field]) -> Vec<[u16; 5]> {
    let report = several_lamps(fields);
    let columns = [LAMP_ID, RED, GREEN, BLUE, INTENSITY].map(|usage| {
        let mut column: Vec<_> = fields
            .iter()
            .filter(|field| Some(field.report) == report && field.usage == usage)
            .filter(|field| field.values == 1)
            .map(|field| field.index)
            .collect();
        column.sort();
        column
    });
    let shortest = columns.iter().map(Vec::len).min().unwrap_or(0);
    (0..shortest)
        .map(|slot| std::array::from_fn(|column| columns[column][slot]))
        .collect()
}

/// Lines the lamps up along the device's longest side. Falls back to their numbers.
fn places(positions: &[[u32; 3]], count: usize) -> Vec<f32> {
    let range = |axis: usize| {
        let along = positions.iter().map(|position| position[axis]);
        let least = along.clone().min().unwrap_or(0);
        (along.max().unwrap_or(0) - least, axis, least)
    };
    let (length, axis, least) = (0..3).map(range).max_by_key(|side| side.0).unwrap();
    if length == 0 {
        return (0..count)
            .map(|lamp| lamp as f32 / (count - 1).max(1) as f32)
            .collect();
    }
    positions
        .iter()
        .map(|position| (position[axis] - least) as f32 / length as f32)
        .collect()
}

impl Drop for Lamps {
    /// Gives the lights back to the device's own effect.
    fn drop(&mut self) {
        if let Ok(report) = self.report_with(AUTONOMOUS) {
            let _ = self.set(report, &[(AUTONOMOUS, 1)]);
        }
    }
}

fn handle(file: &File) -> HANDLE {
    HANDLE(file.as_raw_handle())
}

fn describe(file: &File) -> Result<(Descriptor, HIDP_CAPS)> {
    let mut data = PHIDP_PREPARSED_DATA::default();
    let mut caps = HIDP_CAPS::default();
    unsafe {
        if !HidD_GetPreparsedData(handle(file), &mut data) {
            return Err(windows::core::Error::from_win32());
        }
        let descriptor = Descriptor(data);
        HidP_GetCaps(data, &mut caps).ok()?;
        Ok((descriptor, caps))
    }
}

const GAME: &str = "GLOWDESK";
const EVENT: &str = "COLOR";
const ZONES: [&str; 12] = [
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
    "twelve",
];
/// GG does not tell how many zones the gear has. Most mice have 3.
const USUAL_ZONES: usize = 3;
const TIMEOUT: Duration = Duration::from_secs(2);
/// GG takes the lights back 15 seconds after the last message.
const HEARTBEAT: Duration = Duration::from_secs(10);

/// SteelSeries GG passes colors on to every SteelSeries device with lights.
struct SteelSeries {
    address: String,
    /// Dropping it stops the heartbeat.
    _alive: Sender<()>,
}

/// GG picks a new port every time it starts.
fn address() -> Result<String> {
    let folder = std::env::var("ProgramData").unwrap_or_default();
    std::fs::read(format!(
        "{folder}/SteelSeries/SteelSeries Engine 3/coreProps.json"
    ))
    .ok()
    .and_then(|file| serde_json::from_slice::<Value>(&file).ok())
    .and_then(|file| Some(file["address"].as_str()?.to_owned()))
    .filter(|address| address.starts_with("127.0.0.1:"))
    .ok_or_else(|| fail("SteelSeries GG is not running."))
}

fn post(address: &str, path: &str, body: Value) -> Result<()> {
    let body = body.to_string();
    let mut stream = TcpStream::connect(address)?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    write!(
        stream,
        "POST /{path} HTTP/1.1\r\nHost: {address}\r\nContent-Type: application/json\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    let mut answer = String::new();
    stream.read_to_string(&mut answer)?;
    if answer.split(' ').nth(1) == Some("200") {
        Ok(())
    } else {
        Err(fail("SteelSeries GG rejected the request."))
    }
}

impl SteelSeries {
    fn connect(on_event: impl Fn(Event) + Send + 'static) -> Result<Self> {
        let address = address()?;
        post(
            &address,
            "game_metadata",
            json!({ "game": GAME, "game_display_name": "Glowdesk", "developer": "Glowdesk" }),
        )?;
        let handler = |device: &str, zone: &str, color: &str| json!({ "device-type": device, "zone": zone, "mode": "context-color", "context-frame-key": color });
        let mut handlers: Vec<_> = ZONES
            .iter()
            .map(|zone| handler("rgb-zoned-device", zone, zone))
            .collect();
        handlers.push(handler("rgb-per-key-zones", "all", ZONES[0]));
        post(
            &address,
            "bind_game_event",
            json!({ "game": GAME, "event": EVENT, "value_optional": true, "handlers": handlers }),
        )?;
        let (alive, stopped) = mpsc::channel();
        let engine = address.clone();
        thread::spawn(move || {
            while stopped.recv_timeout(HEARTBEAT) == Err(RecvTimeoutError::Timeout) {
                if post(&engine, "game_heartbeat", json!({ "game": GAME })).is_err() {
                    return on_event(Event::Disconnected);
                }
            }
            let _ = post(&engine, "stop_game", json!({ "game": GAME }));
        });
        Ok(Self {
            address,
            _alive: alive,
        })
    }

    fn show(&self, colors: &[Rgb], zones: usize) -> Result<()> {
        post(
            &self.address,
            "game_event",
            json!({ "game": GAME, "event": EVENT, "data": { "value": 1, "frame": frame(colors, zones) } }),
        )
    }
}

/// A color for each zone. Gear with more zones than `zones` starts over.
fn frame(colors: &[Rgb], zones: usize) -> Value {
    let zones = stretch(colors, zones.clamp(1, ZONES.len()));
    ZONES
        .iter()
        .zip(zones.iter().cycle())
        .map(|(zone, [red, green, blue])| {
            let color = json!({ "red": red, "green": green, "blue": blue });
            (zone.to_string(), color)
        })
        .collect::<serde_json::Map<_, _>>()
        .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brightness_and_off_become_part_of_the_color() {
        let mut look = Update {
            brightness: Some(127),
            rgb: Some([254, 100, 0]),
            ..Default::default()
        };
        assert_eq!(colors(&look), [[127, 50, 0]]);
        look.on = Some(false);
        look.colors = Some(vec![[9; 3]; 2]);
        assert_eq!(colors(&look), [[0; 3]; 2]);
    }

    #[test]
    fn effects_run_over_the_zones() {
        let frame = frame(&[[255, 0, 0], [0, 0, 255]], 2);
        assert_eq!(frame["one"]["red"], 255);
        assert_eq!(frame["two"]["blue"], 255);
        assert_eq!(frame["three"], frame["one"]);
        assert_eq!(frame["twelve"], frame["two"]);
    }

    #[test]
    fn lamps_line_up_along_the_longest_side() {
        let positions = [[10, 0, 5], [30, 5, 5], [20, 0, 5]];
        assert_eq!(places(&positions, 3), [0.0, 1.0, 0.5]);
        assert_eq!(places(&[[7; 3]; 3], 3), [0.0, 0.5, 1.0]);
        assert_eq!(places(&[], 2), [0.0, 1.0]);
    }

    #[test]
    fn finds_the_fields_for_several_lamps() {
        let field = |report, usage, index, values| Field {
            usage,
            report,
            collection: 0,
            index,
            values,
        };
        let mut fields = vec![field(5, FIRST_LAMP, 1, 1), field(5, RED, 2, 1)];
        assert!(slots(&fields).is_empty());
        // Windows lists fields in any order.
        for (index, usage) in [LAMP_ID, LAMP_ID, RED, GREEN, BLUE, INTENSITY]
            .into_iter()
            .chain([RED, GREEN, BLUE, INTENSITY])
            .enumerate()
        {
            fields.insert(0, field(4, usage, 20 + index as u16, 1));
        }
        assert_eq!(slots(&fields), [[20, 22, 23, 24, 25], [21, 26, 27, 28, 29]]);
    }

    #[test]
    fn reads_the_maker_from_a_path() {
        let path = r"\\?\hid#vid_048d&pid_5711&mi_00#8&1&0&0000#{4d1e}";
        assert_eq!(device_of(path).unwrap(), "VID_048D&PID_5711");
        assert_eq!(device_of("HID"), None);
    }

    /// Shows red, green and blue on every light of this computer, 4 seconds each.
    #[test]
    #[ignore]
    fn controls_real_parts() {
        let found = list();
        println!("{found:?}");
        let parts: Vec<_> = found
            .iter()
            .map(|f| Part::connect(&f.id, |_| {}).unwrap())
            .collect();
        for rgb in [[255, 0, 0], [0, 255, 0], [0, 0, 255]] {
            for part in &parts {
                let start = std::time::Instant::now();
                part.write(&Update {
                    rgb: Some(rgb),
                    ..Default::default()
                })
                .unwrap();
                println!("{rgb:?} {:?}", start.elapsed());
            }
            thread::sleep(Duration::from_secs(4));
        }
    }
}
