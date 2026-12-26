//! What each family of LED controllers understands.
//!
//! Sources: elkbledom (ELK, MELK, LEDBLE, X-Rocker, DMRRBA), bj_led,
//! ble-led-protocols (Triones), SP110E, uniled (SP110E, SP60xE) and govee_ble_lights.

use crate::Update;
use std::ops::RangeInclusive;
use windows::core::GUID;

/// A command byte. Values above 0xFF stand for something filled in when sending.
type Byte = u16;
const R: Byte = 0x100;
const G: Byte = 0x101;
const B: Byte = 0x102;
/// Brightness, 1 to 100.
const LEVEL: Byte = 0x103;
/// Brightness, 1 to 255.
const LEVEL_255: Byte = 0x104;
const EFFECT: Byte = 0x105;
/// For controllers that count effects from zero.
const EFFECT_FROM_0: Byte = 0x106;
/// Speed, 1 to 100.
const SPEED: Byte = 0x107;
const SPEED_10: Byte = 0x108;
const SPEED_186: Byte = 0x109;
/// 31 is the slowest and 1 the fastest.
const DELAY_31: Byte = 0x10A;

pub struct Controller {
    /// The advertised name starts with one of these.
    names: &'static [&'static str],
    /// The characteristic that takes commands.
    pub characteristic: GUID,
    /// Also try this one on a device with an unknown name.
    fallback: bool,
    on: &'static [Byte],
    off: &'static [Byte],
    color: &'static [&'static [Byte]],
    /// Empty when the controller has no brightness command, so the color is dimmed instead.
    brightness: &'static [Byte],
    effect: &'static [Byte],
    /// Empty when the speed is part of the effect command.
    speed: &'static [Byte],
    /// Which list of effect names the window shows.
    pub modes: &'static str,
    pub effects: Option<RangeInclusive<u8>>,
    /// Fill up to 19 bytes and add an XOR checksum.
    checksum: bool,
    /// The controller hangs up unless it hears this every two seconds.
    keep_alive: &'static [Byte],
}

const fn uuid16(short: u16) -> GUID {
    GUID::from_values(
        short as u32,
        0,
        0x1000,
        [0x80, 0, 0, 0x80, 0x5f, 0x9b, 0x34, 0xfb],
    )
}

const ELK: Controller = Controller {
    names: &["ELK-"],
    characteristic: uuid16(0xfff3),
    fallback: true,
    on: &[0x7e, 0, 4, 0xf0, 0, 1, 0xff, 0, 0xef],
    off: &[0x7e, 0, 4, 0, 0, 0, 0xff, 0, 0xef],
    color: &[&[0x7e, 0, 5, 3, R, G, B, 0, 0xef]],
    brightness: &[0x7e, 4, 1, LEVEL, 0xff, 0, 0xff, 0, 0xef],
    effect: &[0x7e, 0, 3, EFFECT, 3, 0, 0, 0, 0xef],
    speed: &[0x7e, 0, 2, SPEED, 0, 0, 0, 0, 0xef],
    modes: "classic",
    effects: Some(135..=156),
    checksum: false,
    keep_alive: &[],
};

const MELK: Controller = Controller {
    names: &["MELK-"],
    fallback: false,
    on: &[0x7e, 4, 4, 0xf0, 0, 1, 0xff, 0, 0xef],
    off: &[0x7e, 4, 4, 0, 0, 0, 0xff, 0, 0xef],
    brightness: &[0x7e, 4, 1, LEVEL, 1, 0xff, 0xff, 0, 0xef],
    effect: &[0x7e, 5, 3, EFFECT, 6, 0xff, 0xff, 0, 0xef],
    speed: &[0x7e, 4, 2, SPEED, 0xff, 0xff, 0xff, 0, 0xef],
    modes: "",
    effects: None,
    ..ELK
};

const LEDBLE: Controller = Controller {
    names: &["LEDBLE"],
    characteristic: uuid16(0xffe1),
    on: &[0x7e, 0, 4, 1, 0, 0, 0, 0, 0xef],
    brightness: &[0x7e, 0, 1, LEVEL, 0, 0, 0, 0, 0xef],
    ..ELK
};

const GOVEE: Controller = Controller {
    names: &["Govee_", "ihoment_"],
    characteristic: GUID::from_u128(0x00010203_0405_0607_0809_0a0b0c0d2b11),
    fallback: true,
    on: &[0x33, 1, 1],
    off: &[0x33, 1, 0],
    color: &[&[0x33, 5, 2, R, G, B]],
    brightness: &[0x33, 4, LEVEL_255],
    effect: &[],
    speed: &[],
    modes: "",
    effects: None,
    checksum: true,
    keep_alive: &[0xaa, 1],
};

/// More specific names come first.
const CONTROLLERS: &[Controller] = &[
    Controller {
        names: &["MELK-OA21"],
        modes: "melk",
        effects: Some(1..=212),
        ..MELK
    },
    Controller {
        names: &["MELK-OF21", "MELK-OG10"],
        on: &[0x7e, 7, 4, 0xff, 0, 1, 2, 1, 0xef],
        off: &[0x7e, 7, 4, 0, 0, 0, 2, 1, 0xef],
        ..MELK
    },
    MELK,
    Controller {
        names: &["ELK-BLEDOB", "ELK-BLEDOM0E"],
        fallback: false,
        on: &[0x7e, 7, 4, 0xff, 0, 1, 2, 1, 0xef],
        off: &[0x7e, 7, 4, 0, 0, 0, 2, 1, 0xef],
        color: &[&[0x7e, 7, 5, 3, R, G, B, 10, 0xef]],
        brightness: &[0x7e, 4, 1, LEVEL, 1, 0xff, 2, 1, 0xef],
        effect: &[0x7e, 7, 3, EFFECT, 3, 0xff, 0xff, 0, 0xef],
        speed: &[0x7e, 7, 2, SPEED, 0, 0, 0, 0, 0xef],
        ..ELK
    },
    Controller {
        names: &["ELK-BULB", "ELK-LAMPL"],
        fallback: false,
        on: &[0x7e, 0, 4, 1, 0, 0, 0, 0, 0xef],
        ..ELK
    },
    ELK,
    Controller {
        names: &["LEDBLE-"],
        fallback: false,
        on: &[0x7e, 0xff, 4, 1, 0xff, 0xff, 0xff, 0xff, 0xef],
        off: &[0x7e, 0xff, 4, 0, 0xff, 0xff, 0xff, 0xff, 0xef],
        color: &[&[0x7e, 0xff, 5, 3, R, G, B, 0xff, 0xef]],
        brightness: &[0x7e, 0xff, 1, LEVEL, 0, 0xff, 0xff, 0xff, 0xef],
        effect: &[0x7e, 0xff, 3, EFFECT, 3, 0xff, 0xff, 0xff, 0xef],
        speed: &[0x7e, 0xff, 2, SPEED, 0, 0xff, 0xff, 0xff, 0xef],
        ..LEDBLE
    },
    LEDBLE,
    Controller {
        names: &["LED-", "JACKYLED"],
        fallback: false,
        on: &[0x7e, 4, 4, 1, 0xff, 0xff, 0xff, 0, 0xef],
        off: &[0x7e, 4, 4, 0, 0, 0, 0, 0, 0xef],
        color: &[&[0x7e, 7, 5, 3, R, B, G, 0, 0xef]],
        brightness: &[0x7e, 4, 1, LEVEL, 0xff, 0xff, 0xff, 0, 0xef],
        effect: &[0x7e, 5, 3, EFFECT, 3, 0xff, 0xff, 0, 0xef],
        ..LEDBLE
    },
    Controller {
        names: &["XROCKER"],
        fallback: false,
        on: &[0x7b, 0xff, 4, 1, 0xff, 0xff, 0xff, 0xff, 0xbf],
        off: &[0x7b, 0xff, 4, 0, 0xff, 0xff, 0xff, 0xff, 0xbf],
        color: &[&[0x7b, 0xff, 5, 3, R, G, B, 0xff, 0xbf]],
        brightness: &[0x7b, 4, 1, LEVEL, 0xff, 0xff, 0xff, 0xff, 0xbf],
        effect: &[0x7b, 0xff, 3, EFFECT, 3, 0xff, 0xff, 0xff, 0xbf],
        speed: &[0x7b, 0xff, 2, SPEED, 0xff, 0xff, 0xff, 0xff, 0xbf],
        ..LEDBLE
    },
    Controller {
        names: &["Triones", "LEDBlue", "LEDBLE", "Dream"],
        characteristic: uuid16(0xffd9),
        on: &[0xcc, 0x23, 0x33],
        off: &[0xcc, 0x24, 0x33],
        color: &[&[0x56, R, G, B, 0, 0xf0, 0xaa]],
        brightness: &[],
        effect: &[0xbb, EFFECT, DELAY_31, 0x44],
        speed: &[],
        modes: "triones",
        effects: Some(0x25..=0x38),
        ..ELK
    },
    Controller {
        names: &["BJ_LED"],
        characteristic: uuid16(0xee01),
        on: &[0x69, 0x96, 2, 1, 1],
        off: &[0x69, 0x96, 2, 1, 0],
        color: &[&[0x69, 0x96, 5, 2, R, G, B]],
        brightness: &[],
        effect: &[0x69, 0x96, 3, 3, EFFECT_FROM_0, SPEED_10],
        speed: &[],
        modes: "bj",
        effects: Some(1..=22),
        ..ELK
    },
    Controller {
        names: &["SP110E"],
        characteristic: uuid16(0xffe1),
        fallback: false,
        on: &[0, 0, 0, 0xaa],
        off: &[0, 0, 0, 0xab],
        // Mode 0x79 is the plain color.
        color: &[&[0x79, 0, 0, 0x2c], &[R, G, B, 0x1e]],
        brightness: &[LEVEL_255, 0, 0, 0x2a],
        effect: &[EFFECT, 0, 0, 0x2c],
        speed: &[SPEED_186, 0, 0, 3],
        modes: "pattern",
        effects: Some(1..=120),
        ..ELK
    },
    Controller {
        names: &["SP602E", "SP608E"],
        characteristic: uuid16(0xffe1),
        fallback: false,
        on: &[0x88, 0x82, 2, 0xff, 1],
        off: &[0x88, 0x82, 2, 0xff, 0],
        // Mode 0x19 is the plain color.
        color: &[
            &[0x88, 0x83, 2, 0xff, 0x19],
            &[0x88, 0x89, 5, 0xff, R, G, B, 0xff],
        ],
        brightness: &[0x88, 0x85, 2, 0xff, LEVEL_255],
        effect: &[0x88, 0x83, 2, 0xff, EFFECT],
        speed: &[0x88, 0x86, 2, 0xff, SPEED_10],
        modes: "banlanx",
        effects: Some(1..=24),
        ..ELK
    },
    Controller {
        names: &["DMRRBA"],
        characteristic: GUID::from_u128(0x6e400002_b5a3_f393_e0a9_e50e24dcca9e),
        fallback: false,
        on: &[0x5a, 1, 2, 1],
        off: &[0x5a, 1, 2, 0],
        color: &[&[0x5a, 7, 1, R, G, B]],
        brightness: &[0x5a, 3, 1, LEVEL, 0],
        effect: &[0x5a, 4, 1, EFFECT],
        speed: &[0x5a, 4, 4, SPEED],
        modes: "dmrrba",
        effects: Some(1..=9),
        ..ELK
    },
    Controller {
        names: &[
            "Govee_H6053",
            "Govee_H6072",
            "Govee_H6102",
            "Govee_H6199",
            "ihoment_H6053",
            "ihoment_H6072",
            "ihoment_H6102",
            "ihoment_H6199",
        ],
        fallback: false,
        color: &[&[0x33, 5, 0x15, 1, R, G, B, 0, 0, 0, 0, 0, 0xff, 0x7f]],
        ..GOVEE
    },
    GOVEE,
];

pub fn is_supported(name: &str) -> bool {
    CONTROLLERS
        .iter()
        .any(|controller| controller.matches(name))
}

/// Controllers worth trying on a device, the best match first.
pub fn candidates(name: &str) -> impl Iterator<Item = &'static Controller> + '_ {
    let by_name = CONTROLLERS
        .iter()
        .filter(move |controller| controller.matches(name));
    by_name.chain(CONTROLLERS.iter().filter(|controller| controller.fallback))
}

impl Controller {
    fn matches(&self, name: &str) -> bool {
        self.names.iter().any(|prefix| name.starts_with(prefix))
    }

    pub fn keep_alive(&self) -> Option<Vec<u8>> {
        (!self.keep_alive.is_empty()).then(|| self.fill(self.keep_alive, &Update::default()))
    }

    /// The commands for `update`. `current` is the whole state after it.
    pub fn commands(&self, update: &Update, current: &Update) -> Vec<Vec<u8>> {
        if update.on == Some(false) {
            return vec![self.fill(self.off, current)];
        }
        let dims_color = self.brightness.is_empty() && update.brightness.is_some();
        let effect_running = current.effect.is_some_and(|effect| effect > 0);
        let speed_is_separate = !self.speed.is_empty();

        let mut templates = vec![];
        if update.on.is_some() {
            templates.push(self.on);
        }
        if current.rgb.is_some() && !effect_running && (update.rgb.is_some() || dims_color) {
            templates.extend(self.color);
        }
        if effect_running
            && (update.effect.is_some() || (update.speed.is_some() && !speed_is_separate))
        {
            templates.push(self.effect);
        }
        if update.speed.is_some() && speed_is_separate {
            templates.push(self.speed);
        }
        if update.brightness.is_some() && !dims_color {
            templates.push(self.brightness);
        }
        templates
            .into_iter()
            .filter(|t| !t.is_empty())
            .map(|t| self.fill(t, current))
            .collect()
    }

    fn fill(&self, template: &[Byte], state: &Update) -> Vec<u8> {
        let level = state.brightness.unwrap_or(254).clamp(1, 254) as u32;
        let speed = state.speed.unwrap_or(127).clamp(1, 254) as u32;
        let scale = |value: u32, max: u32| (value * max).div_ceil(254) as u8;
        let rgb = state
            .rgb
            .unwrap_or([255; 3])
            .map(|channel| match self.brightness {
                [] => (channel as u32 * level / 254) as u8,
                _ => channel,
            });
        let effect = state.effect.unwrap_or(0);
        let mut bytes: Vec<u8> = template
            .iter()
            .map(|byte| match *byte {
                R => rgb[0],
                G => rgb[1],
                B => rgb[2],
                LEVEL => scale(level, 100),
                LEVEL_255 => scale(level, 255),
                EFFECT => effect,
                EFFECT_FROM_0 => effect.saturating_sub(1),
                SPEED => scale(speed, 100),
                SPEED_10 => scale(speed, 10),
                SPEED_186 => scale(speed, 186),
                DELAY_31 => 32 - scale(speed, 31),
                literal => literal as u8,
            })
            .collect();
        if self.checksum {
            bytes.resize(19, 0);
            bytes.push(bytes.iter().fold(0, |sum, byte| sum ^ byte));
        }
        bytes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn send(name: &str, update: Update) -> Vec<Vec<u8>> {
        candidates(name).next().unwrap().commands(&update, &update)
    }

    #[test]
    fn picks_the_most_specific_controller() {
        let modes = |name| candidates(name).next().unwrap().modes;
        assert_eq!(
            [
                modes("MELK-OA21 F0"),
                modes("MELK-OA10"),
                modes("ELK-BLEDOM")
            ],
            ["melk", "", "classic"]
        );
        assert!(
            is_supported("Govee_H6159_1234") && !is_supported("Trust ASTO") && !is_supported("")
        );
    }

    #[test]
    fn turning_off_sends_nothing_else() {
        let update = Update {
            on: Some(false),
            brightness: Some(200),
            ..Default::default()
        };
        assert_eq!(
            send("MELK-OA21", update),
            [[0x7e, 4, 4, 0, 0, 0, 0xff, 0, 0xef]]
        );
    }

    #[test]
    fn scales_brightness_without_reaching_zero() {
        let level = |value| {
            send(
                "MELK-OA21",
                Update {
                    brightness: Some(value),
                    ..Default::default()
                },
            )[0][3]
        };
        assert_eq!(
            [level(0), level(1), level(127), level(254), level(255)],
            [1, 1, 50, 100, 100]
        );
    }

    #[test]
    fn dims_the_color_when_there_is_no_brightness_command() {
        let current = Update {
            rgb: Some([254, 100, 0]),
            brightness: Some(127),
            ..Default::default()
        };
        let update = Update {
            brightness: Some(127),
            ..Default::default()
        };
        let triones = candidates("Triones-1").next().unwrap();
        assert_eq!(
            triones.commands(&update, &current),
            [[0x56, 127, 50, 0, 0, 0xf0, 0xaa]]
        );
    }

    #[test]
    fn resends_the_effect_when_it_carries_the_speed() {
        let current = Update {
            effect: Some(0x25),
            speed: Some(254),
            ..Default::default()
        };
        let update = Update {
            speed: Some(254),
            ..Default::default()
        };
        let triones = candidates("Triones-1").next().unwrap();
        assert_eq!(triones.commands(&update, &current), [[0xbb, 0x25, 1, 0x44]]);
    }

    #[test]
    fn govee_packets_are_padded_and_checksummed() {
        let packet = &send(
            "Govee_H6159",
            Update {
                on: Some(true),
                ..Default::default()
            },
        )[0];
        assert_eq!(
            (packet.len(), &packet[..3], packet[19]),
            (20, &[0x33, 1, 1][..], 0x33)
        );
        assert_eq!(GOVEE.keep_alive().unwrap()[19], 0xab);
    }
}
