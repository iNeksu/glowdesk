//! Makes a light follow the music or the screen. Each light has its own thread and settings.
//! It runs here because Windows slows down timers in a hidden window.

use crate::{
    music::{Levels, Music, BANDS},
    screen::{Picture, Screen},
    Rgb, Update,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

/// At least this long between two flashes, which keeps them under three a second.
const FLASH_GAP: f32 = 0.34;
/// Smaller steps up do not count as a flash.
const SMALL_STEP: f32 = 0.05;
/// How bright a light stays between sounds.
const REST: f32 = 0.1;
/// Repeats the look this often even when nothing changes, in case one got lost.
const REPEAT: Duration = Duration::from_secs(1);
const PREVIEW: Duration = Duration::from_millis(100);

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    #[default]
    Music,
    Screen,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    /// Low sounds at one end, high ones at the other.
    #[default]
    Spectrum,
    /// Brighter with the bass.
    Pulse,
    /// Fills up with the volume.
    Meter,
    /// Another color with each beat.
    Beat,
}

/// Mirrors `Follow` in follow.ts.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Options {
    pub source: Source,
    /// The brightest point, 1 to 254.
    pub brightness: u8,
    /// Milliseconds between changes that the light keeps up with.
    pub interval: u32,
    /// 0 reacts at once, 100 glides.
    pub smooth: u8,
    pub reverse: bool,
    pub style: Style,
    pub colors: Vec<Rgb>,
    /// A name from `screen::monitors`, or empty for the main one.
    pub monitor: String,
    /// The part of the screen to follow: left, top, right and bottom, from 0 to 1.
    pub area: [f32; 4],
}

/// What the interface shows while a light follows something.
#[derive(Clone, Debug, Serialize)]
pub struct Shown {
    pub colors: Vec<Rgb>,
    /// Nothing plays, or the screen cannot be read.
    pub quiet: bool,
}

pub struct Follow {
    options: Arc<Mutex<Options>>,
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}

impl Follow {
    /// `leds` is `None` for a bulb, which takes its color and brightness apart. Runs until `write`
    /// returns false or it is stopped.
    pub fn start(
        options: Options,
        leds: Option<usize>,
        write: impl FnMut(&Update) -> bool + Send + 'static,
        show: impl FnMut(Shown) + Send + 'static,
    ) -> Self {
        let options = Arc::new(Mutex::new(options));
        let stop = Arc::new(AtomicBool::new(false));
        let (wanted, stopped) = (options.clone(), stop.clone());
        Self {
            options,
            stop,
            thread: thread::spawn(move || run(&wanted, &stopped, leds, write, show)),
        }
    }

    /// Changes the options without a break. Returns false when it has to be started anew.
    pub fn tune(&self, new: &Options) -> bool {
        let mut options = self.options.lock().unwrap();
        let fits = options.source == new.source && options.monitor == new.monitor;
        if fits && !self.thread.is_finished() {
            *options = new.clone();
            return true;
        }
        false
    }

    /// Returns after the last write, so a late one cannot override what comes next.
    pub fn stop(self) {
        self.stop.store(true, Ordering::Relaxed);
        let _ = self.thread.join();
    }
}

enum Input {
    Music(Arc<Music>),
    Screen(Arc<Screen>),
}

fn run(
    wanted: &Mutex<Options>,
    stop: &AtomicBool,
    leds: Option<usize>,
    mut write: impl FnMut(&Update) -> bool,
    mut show: impl FnMut(Shown),
) {
    let input = {
        let options = wanted.lock().unwrap();
        match options.source {
            Source::Music => Input::Music(Music::open()),
            Source::Screen => Input::Screen(Screen::open(&options.monitor)),
        }
    };
    let spots = leds.unwrap_or(1).max(1);
    let mut glide = vec![Glide::default(); spots];
    let (mut last, mut written) = (Update::default(), None::<Instant>);
    let (mut brightness, mut previewed) = (None, None::<Instant>);
    let start = Instant::now();
    let (mut before, mut due) = (start, start);
    while !stop.load(Ordering::Relaxed) {
        let options = wanted.lock().unwrap().clone();
        let now = Instant::now();
        let step = (now - before).as_secs_f32();
        before = now;

        let (mut targets, quiet) = match &input {
            Input::Music(music) => {
                let levels = music.levels();
                let time = (now - start).as_secs_f32();
                (
                    from_music(&levels, &options, time, spots),
                    levels.all < 0.02,
                )
            }
            Input::Screen(screen) => match screen.picture() {
                Some(picture) => (from_screen(&picture, options.area, spots), false),
                None => (vec![[0.0; 3]; spots], true),
            },
        };
        if options.reverse {
            targets.reverse();
        }
        let colors: Vec<[f32; 3]> = glide
            .iter_mut()
            .zip(targets)
            .map(|(glide, target)| glide.next(target, step, options.smooth, options.source))
            .collect();

        let mut update = match leds {
            None => for_bulb(colors[0], options.brightness, options.interval),
            Some(_) if spots > 1 => Update {
                colors: Some(colors.iter().map(|&color| for_leds(color)).collect()),
                ..Default::default()
            },
            Some(_) => Update {
                rgb: Some(for_leds(colors[0])),
                ..Default::default()
            },
        };
        // A strip takes brightness as a separate, slow command.
        if leds.is_some() && brightness != Some(options.brightness) {
            brightness = Some(options.brightness);
            update.brightness = brightness;
        }
        if update != last || written.is_none_or(|at| at.elapsed() > REPEAT) {
            last = Update {
                brightness: update.brightness.filter(|_| leds.is_none()),
                ..update.clone()
            };
            update.on = written.is_none().then_some(true);
            if !write(&update) {
                return;
            }
            written = Some(Instant::now());
        }
        if previewed.is_none_or(|at| at.elapsed() >= PREVIEW) {
            previewed = Some(now);
            let colors = colors.iter().map(|&color| bytes(color)).collect();
            show(Shown { colors, quiet });
        }

        due =
            Instant::now().max(due + Duration::from_millis(options.interval.clamp(33, 600) as u64));
        // In short steps, so stopping does not wait for a slow bulb.
        while !stop.load(Ordering::Relaxed) {
            let left = due.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            thread::sleep(left.min(Duration::from_millis(30)));
        }
    }
}

/// Moves one LED towards its color, without flashing.
#[derive(Clone)]
struct Glide {
    color: [f32; 3],
    level: f32,
    rising: bool,
    /// Seconds since the last flash started.
    since: f32,
}

impl Default for Glide {
    fn default() -> Self {
        Self {
            color: [0.0; 3],
            level: 0.0,
            rising: false,
            since: FLASH_GAP,
        }
    }
}

impl Glide {
    /// `target` and the result have the brightness worked into the color.
    fn next(&mut self, target: [f32; 3], step: f32, smooth: u8, source: Source) -> [f32; 3] {
        let part = smooth.min(100) as f32 / 100.0;
        // How long it takes to get half of the way.
        let half = 0.02 + 0.6 * part * part;
        let share = 1.0 - 0.5f32.powf(step / half);
        let wanted = level_of(target);
        if wanted > 0.004 {
            for (now, to) in self.color.iter_mut().zip(target) {
                *now += (to / wanted - *now) * share;
            }
        }
        // Music goes up at once and only fades slowly. A film changes both ways alike.
        let up = match source {
            Source::Music => wanted,
            Source::Screen => self.level + (wanted - self.level) * share,
        };
        self.since += step;
        if wanted > self.level {
            let small = up - self.level <= SMALL_STEP;
            if !self.rising && !small && self.since < FLASH_GAP {
                // Too soon for another flash, so it holds.
                return self.shown();
            }
            if !self.rising && !small {
                self.since = 0.0;
            }
            self.rising = !small;
            self.level = up;
        } else {
            self.rising = false;
            self.level += (wanted - self.level) * share;
        }
        self.shown()
    }

    fn shown(&self) -> [f32; 3] {
        let most = level_of(self.color).max(0.004);
        self.color.map(|value| value / most * self.level)
    }
}

fn level_of(color: [f32; 3]) -> f32 {
    color.into_iter().fold(0.0, f32::max)
}

/// A color between the given ones, where 0 is the first and 1 the last.
fn blend(colors: &[Rgb], at: f32) -> [f32; 3] {
    let Some(last) = colors.len().checked_sub(1) else {
        return [1.0; 3];
    };
    let at = at.clamp(0.0, 1.0) * last as f32;
    let (from, to) = (colors[at as usize], colors[(at as usize + 1).min(last)]);
    std::array::from_fn(|c| {
        let (from, to) = (from[c] as f32, to[c] as f32);
        (from + (to - from) * at.fract()) / 255.0
    })
}

/// Runs from 0 to 1 and back again.
fn there_and_back(at: f32) -> f32 {
    1.0 - (at.rem_euclid(2.0) - 1.0).abs()
}

fn from_music(levels: &Levels, options: &Options, time: f32, spots: usize) -> Vec<[f32; 3]> {
    let colors = &options.colors;
    let lit = |color: [f32; 3], level: f32| {
        let level = REST + (1.0 - REST) * level.clamp(0.0, 1.0);
        color.map(|value| value * level)
    };
    let place = |spot: usize| spot as f32 / (spots - 1).max(1) as f32;
    (0..spots)
        .map(|spot| match options.style {
            Style::Spectrum if spots > 1 => {
                let at = place(spot) * (BANDS - 1) as f32;
                let next = levels.bands[(at as usize + 1).min(BANDS - 1)];
                let level = levels.bands[at as usize];
                lit(
                    blend(colors, place(spot)),
                    level + (next - level) * at.fract(),
                )
            }
            Style::Spectrum => {
                // One light shows where most of the sound is.
                let total: f32 = levels.bands.iter().map(|level| level * level).sum();
                let bands = levels.bands.iter().enumerate();
                let middle: f32 = bands.map(|(band, level)| band as f32 * level * level).sum();
                let at = middle / total.max(0.0001) / (BANDS - 1) as f32;
                // The average hardly ever gets near the ends.
                lit(blend(colors, (at - 0.5) * 1.8 + 0.5), levels.all)
            }
            Style::Pulse => {
                let at = there_and_back(time / 12.0 + place(spot) * 0.6);
                lit(blend(colors, at), levels.bass)
            }
            Style::Meter if spots > 1 => {
                let full = levels.all * spots as f32 - spot as f32;
                lit(blend(colors, place(spot)), full)
            }
            Style::Meter => lit(blend(colors, levels.all), levels.all),
            Style::Beat => {
                let color = colors.get(levels.beats as usize % colors.len().max(1));
                let color = color.map_or([1.0; 3], |color| color.map(|v| v as f32 / 255.0));
                lit(color, 0.35 + 0.65 * levels.bass)
            }
        })
        .collect()
}

/// Several LEDs share the area along its longer side.
fn from_screen(picture: &Picture, area: [f32; 4], spots: usize) -> Vec<[f32; 3]> {
    let [left, top, right, bottom] = area.map(|side| side.clamp(0.0, 1.0));
    let down = bottom - top > right - left;
    (0..spots)
        .map(|spot| {
            let part = |from: f32, to: f32| {
                let size = (to - from) / spots as f32;
                let start = from + size * spot as f32;
                (start, start + size)
            };
            let color = if down {
                let (top, bottom) = part(top, bottom);
                picture.average([left, top, right, bottom])
            } else {
                let (left, right) = part(left, right);
                picture.average([left, top, right, bottom])
            };
            stronger(color)
        })
        .collect()
}

/// An average looks paler than what it was made of.
fn stronger(color: [f32; 3]) -> [f32; 3] {
    let most = level_of(color);
    color.map(|value| (most - (most - value) * 1.35).max(0.0))
}

fn bytes(color: [f32; 3]) -> Rgb {
    color.map(|value| (value * 255.0).round() as u8)
}

/// LEDs look too bright at low levels, so this dims them on a curve. Matches `forLeds` in engine.ts.
fn for_leds(color: [f32; 3]) -> Rgb {
    let level = level_of(color).powf(0.6);
    bytes(color.map(|value| value * level))
}

fn for_bulb(color: [f32; 3], brightness: u8, interval: u32) -> Update {
    let level = level_of(color);
    let color = if level > 0.004 {
        color.map(|value| value / level)
    } else {
        [1.0; 3]
    };
    Update {
        xy: Some(to_xy(color)),
        brightness: Some((brightness as f32 * level).round().clamp(1.0, 254.0) as u8),
        fade: Some((interval / 100).max(1) as u16),
        ..Default::default()
    }
}

/// Matches `rgbToXy` in color.ts.
fn to_xy(color: [f32; 3]) -> [u16; 2] {
    let [r, g, b] = color.map(|value| {
        if value <= 0.04045 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    });
    let x = 0.4124 * r + 0.3576 * g + 0.1805 * b;
    let y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
    [x, y].map(|axis| (axis / (x + y + z) * 65535.0).round() as u16)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    const RED_TO_BLUE: [Rgb; 2] = [[255, 0, 0], [0, 0, 255]];

    fn options(style: Style) -> Options {
        Options {
            style,
            colors: RED_TO_BLUE.into(),
            ..Default::default()
        }
    }

    #[test]
    fn never_flashes_more_than_three_times_a_second() {
        for source in [Source::Music, Source::Screen] {
            let (mut glide, mut last, mut falling, mut flashes) = (Glide::default(), 0.0, true, 0);
            // Ten flashes a second for 5 seconds.
            for frame in 0..150 {
                let on = frame % 3 == 0;
                let color = glide.next([on as u8 as f32; 3], 1.0 / 30.0, 0, source);
                let level = level_of(color);
                if level > last + 0.1 && falling {
                    (falling, flashes) = (false, flashes + 1);
                } else if level < last {
                    falling = true;
                }
                last = level;
            }
            assert!((5..=15).contains(&flashes), "{source:?} {flashes}");
        }
    }

    #[test]
    fn music_lights_the_leds_that_belong_to_it() {
        let mut levels = Levels {
            all: 0.5,
            ..Default::default()
        };
        levels.bands[0] = 1.0;
        let spectrum = from_music(&levels, &options(Style::Spectrum), 0.0, 16);
        assert_eq!(spectrum[0], [1.0, 0.0, 0.0]);
        assert!(level_of(spectrum[8]) <= REST);
        let meter = from_music(&levels, &options(Style::Meter), 0.0, 10);
        let full: Vec<_> = meter.iter().map(|&led| level_of(led) > 0.4).collect();
        assert_eq!(full, [[true; 5], [false; 5]].concat());
        // Low sounds take a single light to the first color.
        let single = from_music(&levels, &options(Style::Spectrum), 0.0, 1)[0];
        assert!(single[0] > 0.4 && single[2] == 0.0, "{single:?}");
        for style in [Style::Spectrum, Style::Pulse, Style::Meter, Style::Beat] {
            let bare = Options {
                style,
                ..Default::default()
            };
            assert_eq!(from_music(&levels, &bare, 3.0, 1).len(), 1);
        }
    }

    #[test]
    fn the_leds_follow_the_longer_side_of_the_area() {
        // Red above, blue below.
        let picture = Picture::of(16, 8, |_, y| {
            if y < 4 {
                [1.0, 0.0, 0.0]
            } else {
                [0.0, 0.0, 1.0]
            }
        });
        let side = from_screen(&picture, [0.0, 0.0, 0.25, 1.0], 4);
        assert_eq!((side[0], side[3]), ([1.0, 0.0, 0.0], [0.0, 0.0, 1.0]));
        let top = from_screen(&picture, [0.0, 0.0, 1.0, 0.25], 4);
        assert!(top.iter().all(|&led| led == [1.0, 0.0, 0.0]));
    }

    #[test]
    fn a_bulb_gets_the_same_color_as_from_the_interface() {
        // toXy({ hue: 0, saturation: 100 }) and white in color.ts.
        assert_eq!(to_xy([1.0, 0.0, 0.0]), [41947, 21625]);
        let white = to_xy([1.0; 3]);
        assert!(
            white[0].abs_diff(20493) < 5 && white[1].abs_diff(21564) < 5,
            "{white:?}"
        );
        let dark = for_bulb([0.0; 3], 200, 400);
        assert_eq!((dark.brightness, dark.fade), (Some(1), Some(4)));
    }

    /// Follows both for 20 seconds with 24 LEDs, for measuring how much of the processor it takes.
    #[test]
    #[ignore]
    fn follows_the_computer() {
        let start = |source| {
            let wanted = Options {
                source,
                interval: 33,
                brightness: 200,
                area: [0.0, 0.0, 1.0, 1.0],
                ..options(Style::Spectrum)
            };
            Follow::start(wanted, Some(24), |_| true, |_| {})
        };
        let both = [Source::Music, Source::Screen].map(start);
        thread::sleep(Duration::from_secs(20));
        let _ = both.map(Follow::stop);
    }

    #[test]
    fn writes_until_the_light_stops_answering() {
        let (sender, sent) = mpsc::channel();
        let mut left = 2;
        let wanted = Options {
            brightness: 200,
            interval: 33,
            ..options(Style::Pulse)
        };
        let write = move |update: &Update| {
            left -= 1;
            sender.send(update.clone()).unwrap();
            left > 0
        };
        let follow = Follow::start(wanted.clone(), Some(1), write, |_| {});
        let first = sent.recv().unwrap();
        assert_eq!((first.on, first.brightness), (Some(true), Some(200)));
        assert_eq!(sent.recv().unwrap().on, None);
        while !follow.thread.is_finished() {
            thread::yield_now();
        }
        assert!(!follow.tune(&wanted));
        follow.stop();
    }
}
