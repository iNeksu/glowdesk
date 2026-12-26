//! Single LEDs on ASUS motherboards with Aura over USB. The commands are known from OpenRGB. The one
//! that makes the board remember a color after a restart is left out.

use crate::{
    ble::fail,
    board::{stretch, Rgb, BREAK, MOST_LEDS},
    pc::{device_of, usage_of},
};
use std::{
    fs::{File, OpenOptions},
    io::Write,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    sync::Mutex,
    thread::sleep,
    time::{Duration, Instant},
};
use windows::{
    core::Result,
    Win32::{
        Devices::HumanInterfaceDevice::HidD_FlushQueue,
        Foundation::{CloseHandle, GetLastError, ERROR_IO_PENDING, HANDLE, WAIT_OBJECT_0},
        Storage::FileSystem::{ReadFile, FILE_FLAG_OVERLAPPED},
        System::{
            Threading::{CreateEventW, WaitForSingleObject},
            IO::{CancelIo, GetOverlappedResult, OVERLAPPED},
        },
    },
};

const REPORT: u8 = 0xec;
const LENGTH: usize = 65;
const ANSWER_MS: u32 = 500;
const LEDS_IN_PACKET: usize = 20;
const DIRECT: u8 = 0xff;
/// The device number of the LEDs on the board itself. The connectors count from 0.
const ON_BOARD: u8 = 4;
const MOST_CHANNELS: u8 = 16;
const BOARDS: [&str; 5] = ["18F3", "1939", "19AF", "1AA6", "1BED"];
/// Controllers on older boards that only drive the ARGB connectors.
const CONNECTORS_ONLY: [&str; 4] = ["1867", "1872", "18A3", "18A5"];

type Packet = [u8; LENGTH];

fn is_one_of(path: &str, products: &[&str]) -> bool {
    device_of(path).is_some_and(|device| {
        device.starts_with("VID_0B05") && products.iter().any(|product| device.ends_with(product))
    })
}

/// The paths of the lighting controllers among all HID devices.
pub fn find(paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .filter(|path| {
            (is_one_of(path, &BOARDS) || is_one_of(path, &CONNECTORS_ONLY))
                && usage_of(path).is_some_and(|usage| {
                    usage.output == LENGTH
                        && (!path.to_ascii_uppercase().contains("PID_19AF")
                            || (usage.page, usage.usage) == (0xff72, 0xa1))
                })
        })
        .cloned()
        .collect()
}

/// What hangs on the controller.
#[derive(Debug, PartialEq)]
struct Layout {
    /// Parts that have to be told to listen to single colors.
    channels: Vec<u8>,
    connectors: u8,
    on_board: usize,
}

pub struct Asus {
    file: File,
    layout: Layout,
    connectors_only: bool,
    last_write: Mutex<Option<Instant>>,
}

impl Asus {
    /// Changes nothing on the board until the first `show`.
    pub fn open(path: &str) -> Result<Self> {
        let mut file = OpenOptions::new().read(true).write(true).open(path)?;
        // Waiting for an answer would block writes on the same handle.
        let answers = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(FILE_FLAG_OVERLAPPED.0)
            .open(path)?;
        let connectors_only = is_one_of(path, &CONNECTORS_ONLY);
        let mut ask = |questions: &[&[u8]], expected: u8| -> Result<Option<Packet>> {
            let _ = unsafe { HidD_FlushQueue(HANDLE(answers.as_raw_handle())) };
            for question in questions {
                file.write_all(&packet(question))?;
            }
            Ok(read(&answers).filter(|answer| answer[1] == expected))
        };
        let table =
            ask(&[&[0xb0]], 0x30)?.ok_or_else(|| fail("The motherboard does not answer."))?;
        let mut kinds = Vec::new();
        while !connectors_only && kinds.len() < MOST_CHANNELS as usize {
            let channel = kinds.len() as u8;
            match ask(&[&[0x31, channel], &[0xb1]], 0x31)? {
                Some(answer) if answer[2] == channel && answer[3] != 0 => kinds.push(answer[3]),
                _ => break,
            }
        }
        let layout = if connectors_only {
            Layout {
                channels: (0..table[4 + 0x02]).collect(),
                connectors: table[4 + 0x02],
                on_board: 0,
            }
        } else {
            layout(&table[4..], &kinds)
        };
        Ok(Self {
            file,
            layout,
            connectors_only,
            last_write: Mutex::default(),
        })
    }

    /// Stretches the colors over every connector with `leds` LEDs, and over the board's own.
    pub fn show(&self, colors: &[Rgb], leds: usize) -> Result<()> {
        let mut last = self.last_write.lock().unwrap();
        let mut file = &self.file;
        if last.is_none_or(|at| at.elapsed() > BREAK) {
            if !self.connectors_only {
                file.write_all(&packet(&[0x52, 0x53, 0, 1]))?;
                sleep(Duration::from_millis(50));
            }
            for &channel in &self.layout.channels {
                file.write_all(&if self.connectors_only {
                    packet(&[0x3b, channel, 0, DIRECT])
                } else {
                    packet(&[0x35, channel, 0, 0, DIRECT])
                })?;
            }
        }
        let connected = stretch(colors, leds.clamp(1, MOST_LEDS));
        for connector in 0..self.layout.connectors {
            for packet in paint(connector, &connected) {
                file.write_all(&packet)?;
            }
        }
        for packet in paint(ON_BOARD, &stretch(colors, self.layout.on_board)) {
            file.write_all(&packet)?;
        }
        *last = Some(Instant::now());
        Ok(())
    }
}

fn packet(start: &[u8]) -> Packet {
    let mut packet = [0; LENGTH];
    packet[0] = REPORT;
    packet[1..=start.len()].copy_from_slice(start);
    packet
}

fn paint(device: u8, leds: &[Rgb]) -> Vec<Packet> {
    let last = leds.len().div_ceil(LEDS_IN_PACKET).saturating_sub(1);
    leds.chunks(LEDS_IN_PACKET)
        .enumerate()
        .map(|(index, some)| {
            // The last packet makes the colors show. Offsets stay under 256 with `MOST_LEDS`.
            let device = device | if index == last { 0x80 } else { 0 };
            let offset = (index * LEDS_IN_PACKET) as u8;
            let start = [0x40, device, offset, some.len() as u8];
            packet(&[&start, some.as_flattened()].concat())
        })
        .collect()
}

/// `table` is the board's description of itself. `kinds` holds what each channel says it drives,
/// which older boards do not tell.
fn layout(table: &[u8], kinds: &[u8]) -> Layout {
    let (connectors, on_board) = (table[0x02], table[0x1b] as usize);
    let has = |kind: u8| kinds.contains(&kind);
    let fixed = kinds.iter().any(|kind| kind & 0xf0 == 0x10);
    let complete = !kinds.is_empty()
        && (on_board == 0 || fixed)
        && (0..connectors).all(|connector| has(0x20 | connector));
    let channels = if complete {
        (0..kinds.len() as u8).collect()
    } else {
        // One channel for the board itself, whichever end it is at.
        (0..connectors + (on_board > 0) as u8).collect()
    };
    Layout {
        channels,
        connectors,
        on_board,
    }
}

/// Waits up to `ANSWER_MS` for the next report.
fn read(file: &File) -> Option<Packet> {
    let handle = HANDLE(file.as_raw_handle());
    let mut answer = [0; LENGTH];
    let mut length = 0;
    unsafe {
        let event = CreateEventW(None, true, false, None).ok()?;
        let mut waiting = OVERLAPPED {
            hEvent: event,
            ..Default::default()
        };
        let started = ReadFile(handle, Some(&mut answer), None, Some(&mut waiting)).is_ok()
            || GetLastError() == ERROR_IO_PENDING;
        let mut done = false;
        if started {
            if WaitForSingleObject(event, ANSWER_MS) != WAIT_OBJECT_0 {
                let _ = CancelIo(handle);
            }
            // Windows may write to `answer` until this returns.
            done = GetOverlappedResult(handle, &waiting, &mut length, true).is_ok();
        }
        let _ = CloseHandle(event);
        (done && length > 0).then_some(answer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_leds_into_packets() {
        let packets = paint(1, &[[1, 2, 3]; 45]);
        assert_eq!(packets.len(), 3);
        assert_eq!(packets[0][..8], [0xec, 0x40, 1, 0, 20, 1, 2, 3]);
        assert_eq!(packets[2][..5], [0xec, 0x40, 0x81, 40, 5]);
        assert_eq!(packets[2][5 + 15..], [0; 45]);
        assert!(paint(ON_BOARD, &[]).is_empty());
    }

    #[test]
    fn reads_what_the_board_has() {
        let mut table = [0; 60];
        (table[0x02], table[0x1b]) = (3, 5);
        let all = |channels: std::ops::Range<u8>| channels.collect::<Vec<_>>();
        // Three fixed channels, then three connectors, as AULA3-AR32-0304 reports them.
        let kinds = [0x10, 0x11, 0x12, 0x20, 0x21, 0x22];
        assert_eq!(layout(&table, &kinds).channels, all(0..6));
        assert_eq!(layout(&table, &[]).channels, all(0..4));
        table[0x1b] = 0;
        assert_eq!(layout(&table, &[]).channels, all(0..3));
    }
}
