//! Single LEDs on Gigabyte motherboards with RGB Fusion 2 over USB.
//! The commands are known from OpenRGB. Ones that the board remembers after a restart are left out.

use crate::{
    ble::fail,
    pc::{device_of, usage_of},
};
use std::{
    fs::{File, OpenOptions},
    os::windows::io::AsRawHandle,
    sync::Mutex,
    thread::sleep,
    time::{Duration, Instant},
};
use windows::{
    core::{Error, Result},
    Win32::{
        Devices::HumanInterfaceDevice::{HidD_GetFeature, HidD_SetFeature},
        Foundation::HANDLE,
    },
};

const REPORT: u8 = 0xcc;
const LENGTH: usize = 64;
/// Turns Windows Dynamic Lighting off and on. Single LEDs need it off.
const DYNAMIC_LIGHTING: u8 = 0x48;
/// One bit for each connector that Glowdesk paints instead of the chip.
const PAINTED: u8 = 0x32;
const LEDS_IN_PACKET: usize = 19;
/// After a break this long the computer may have slept, which resets the chip.
pub const BREAK: Duration = Duration::from_secs(3);

/// The newest chip. The others are IT8297, IT8950, IT5702 and one on expansion boards.
const NEWEST: &str = "VID_048D&PID_5711";
const EXPANSION: &str = "VID_0414&PID_A100";
const CHIPS: [&str; 5] = [
    NEWEST,
    EXPANSION,
    "VID_048D&PID_8297",
    "VID_048D&PID_8950",
    "VID_048D&PID_5702",
];

/// Headers of the ARGB connectors.
const CONNECTORS: [u8; 3] = [0x58, 0x59, 0x62];
/// LEDs built into boards with the newest chip: the header and the most that any board has.
const BUILT_IN: [(u8, usize); 2] = [(0x64, 12), (0x65, 9)];
pub const USUAL_LEDS: usize = 60;
pub const MOST_LEDS: usize = 120;

pub type Rgb = [u8; 3];

pub struct Board {
    file: File,
    chip: String,
    /// Dynamic Lighting is there to be turned off.
    dynamic: bool,
    /// Where red, green and blue go in each LED's three bytes, for connectors 1 and 2.
    orders: [[usize; 3]; 2],
    last_write: Mutex<Option<Instant>>,
}

/// The id of the board's lights and the path that takes commands.
pub fn find(paths: &[String]) -> Option<(String, String)> {
    let commands = paths.iter().find(|path| {
        device_of(path).is_some_and(|device| CHIPS.contains(&device.as_str()))
            && usage_of(path).is_some_and(|usage| (usage.page, usage.usage) == (0xff89, 0xcc))
    })?;
    // Boards with the newest chip were saved under the path of their Dynamic Lighting part.
    let id = paths
        .iter()
        .find(|path| {
            path.to_ascii_uppercase()
                .contains("VID_048D&PID_5711&MI_00")
        })
        .filter(|_| device_of(commands).as_deref() == Some(NEWEST));
    Some((id.unwrap_or(commands).clone(), commands.clone()))
}

impl Board {
    /// Changes nothing on the board until the first `show`.
    pub fn open(path: &str) -> Result<Self> {
        let file = OpenOptions::new().read(true).write(true).open(path)?;
        let mut board = Self {
            file,
            chip: device_of(path).ok_or_else(|| fail("The motherboard does not answer."))?,
            dynamic: false,
            orders: [[1, 0, 2]; 2],
            last_write: Mutex::default(),
        };
        board.send(&[REPORT, 0x60])?;
        let mut about = [0u8; LENGTH];
        about[0] = REPORT;
        let data = about.as_mut_ptr().cast();
        if !unsafe { HidD_GetFeature(board.handle(), data, LENGTH as u32) } {
            return Err(Error::from_win32());
        }
        board.dynamic = board.is_newest() || about[11] & 2 != 0;
        board.orders = [44, 48].map(|at| order(&about[at..at + 3]));
        Ok(board)
    }

    fn is_newest(&self) -> bool {
        self.chip == NEWEST
    }

    /// The newest chip takes 0 for on. OpenRGB found 1 for on with the older ones.
    fn dynamic_lighting(&self, on: bool) -> Result<()> {
        if self.dynamic {
            self.send(&[REPORT, DYNAMIC_LIGHTING, (on != self.is_newest()) as u8])?;
        }
        Ok(())
    }

    fn handle(&self) -> HANDLE {
        HANDLE(self.file.as_raw_handle())
    }

    fn send(&self, start: &[u8]) -> Result<()> {
        let mut packet = [0u8; LENGTH];
        packet[..start.len()].copy_from_slice(start);
        if unsafe { HidD_SetFeature(self.handle(), packet.as_ptr().cast(), LENGTH as u32) } {
            Ok(())
        } else {
            Err(Error::from_win32())
        }
    }

    /// Stretches the colors over every connector with `leds` LEDs, and over the board's own.
    pub fn show(&self, colors: &[Rgb], leds: usize) -> Result<()> {
        let mut last = self.last_write.lock().unwrap();
        if last.is_none_or(|at| at.elapsed() > BREAK) {
            self.dynamic_lighting(false)?;
            if last.is_none() {
                sleep(Duration::from_millis(300));
            }
            let painted = match self.chip.as_str() {
                NEWEST => 0x7b,
                EXPANSION => 0x01,
                _ => 0x03,
            };
            self.send(&[REPORT, PAINTED, painted])?;
            sleep(Duration::from_millis(50));
        }
        let connectors = match self.chip.as_str() {
            NEWEST => 3,
            EXPANSION => 1,
            _ => 2,
        };
        for (index, &header) in CONNECTORS[..connectors].iter().enumerate() {
            let order = self.orders.get(index).unwrap_or(&self.orders[1]);
            self.paint(header, &stretch(colors, leds.clamp(1, MOST_LEDS)), order)?;
        }
        if self.is_newest() {
            for (header, leds) in BUILT_IN {
                self.paint(header, &stretch(colors, leds), &[1, 0, 2])?;
            }
        }
        // 12 V connectors and older boards' own LEDs have one color at a time.
        self.send(&plain(colors[0], self.is_newest()))?;
        self.send(&[REPORT, 0x28, 0xff, if self.is_newest() { 0x07 } else { 0 }])?;
        *last = Some(Instant::now());
        Ok(())
    }

    fn paint(&self, header: u8, leds: &[Rgb], order: &[usize; 3]) -> Result<()> {
        for (index, some) in leds.chunks(LEDS_IN_PACKET).enumerate() {
            let [low, high] = ((index * LEDS_IN_PACKET * 3) as u16).to_le_bytes();
            let mut packet = vec![REPORT, header, low, high, some.len() as u8 * 3];
            for rgb in some {
                let mut bytes = [0; 3];
                for (level, &at) in rgb.iter().zip(order) {
                    bytes[at] = *level;
                }
                packet.extend(bytes);
            }
            self.send(&packet)?;
        }
        Ok(())
    }
}

impl Drop for Board {
    /// Gives the lights back to Windows.
    fn drop(&mut self) {
        if self.last_write.lock().unwrap().is_some() {
            let _ = self.send(&[REPORT, PAINTED, 0]);
            let _ = self.dynamic_lighting(true);
        }
    }
}

/// One still color for every part that has no single LEDs.
fn plain([red, green, blue]: Rgb, newest: bool) -> [u8; 17] {
    let mut packet = [0; 17];
    packet[..4].copy_from_slice(&[REPORT, 0x20, 0xff, if newest { 0x07 } else { 0 }]);
    // The still effect at full brightness.
    packet[11..].copy_from_slice(&[1, 255, 0, blue, green, red]);
    packet
}

/// The chip lists the places of blue, green and red. Falls back to the usual green, red, blue.
fn order(places: &[u8]) -> [usize; 3] {
    let mut sorted = places.to_vec();
    sorted.sort();
    if sorted == [0, 1, 2] {
        [places[2], places[1], places[0]].map(usize::from)
    } else {
        [1, 0, 2]
    }
}

/// Spreads a few colors over many LEDs and blends between them.
pub fn stretch(colors: &[Rgb], leds: usize) -> Vec<Rgb> {
    (0..leds)
        .map(|led| blend(colors, (led * colors.len()) as f32 / leds as f32))
        .collect()
}

/// The color at a place such as 1.5, which is halfway between the second and the third.
pub fn blend(colors: &[Rgb], place: f32) -> Rgb {
    let Some(&last) = colors.last() else {
        return [0; 3];
    };
    let (from, share) = (place as usize, place.fract());
    let color = |index| colors.get(index).copied().unwrap_or(last);
    let (from, next) = (color(from), color(from + 1));
    std::array::from_fn(|c| {
        let (a, b) = (from[c] as f32, next[c] as f32);
        (a + (b - a) * share).round() as u8
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colors_blend_over_the_leds() {
        let red_to_blue = [[200, 0, 0], [0, 0, 200]];
        assert_eq!(
            stretch(&red_to_blue, 4),
            [[200, 0, 0], [100, 0, 100], [0, 0, 200], [0, 0, 200]]
        );
        assert_eq!(stretch(&[[9, 9, 9]], 3), [[9, 9, 9]; 3]);
        assert_eq!(stretch(&red_to_blue, 1), [[200, 0, 0]]);
    }

    #[test]
    fn plain_parts_get_blue_first() {
        let packet = plain([1, 2, 3], false);
        assert_eq!(packet[..4], [0xcc, 0x20, 0xff, 0]);
        assert_eq!(packet[11..], [1, 255, 0, 3, 2, 1]);
    }

    #[test]
    fn follows_the_color_order_of_the_strip() {
        // Blue is third, green first, red second.
        assert_eq!(order(&[2, 0, 1]), [1, 0, 2]);
        assert_eq!(order(&[0, 1, 2]), [2, 1, 0]);
        assert_eq!(order(&[0, 0, 0]), [1, 0, 2]);
    }
}
