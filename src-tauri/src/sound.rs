//! Listens to the microphone for claps. Nothing is recorded, kept or sent.

use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};
use windows::{
    core::{Result, HSTRING},
    Devices::Enumeration::{DeviceClass, DeviceInformation},
    Win32::{
        Media::Audio::*,
        System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED},
    },
};

const RATE: u32 = 48_000;
/// 5 milliseconds.
const BLOCK: usize = 240;
const BLOCK_MS: u32 = 5;
const MOST_CLAPS: u8 = 4;
const RETRY: Duration = Duration::from_secs(5);

pub enum Heard {
    /// How loud the last moment was, on the same 0 to 100 scale as the sensitivity.
    Level(u8),
    /// This many claps in a row, 1 to `MOST_CLAPS`.
    Claps(u8),
    /// The microphone does not work. Glowdesk keeps trying.
    Failed,
}

#[derive(Debug, Serialize)]
pub struct Microphone {
    pub id: String,
    pub name: String,
}

/// Every microphone that is plugged in.
pub fn microphones() -> Result<Vec<Microphone>> {
    let found = DeviceInformation::FindAllAsyncDeviceClass(DeviceClass::AudioCapture)?.get()?;
    found
        .into_iter()
        .map(|device| {
            // Looks like \\?\SWD#MMDEVAPI#{0.0.1.00000000}.{...}#{...}, and the part in the middle is
            // what the audio functions take.
            let path = device.Id()?.to_string();
            Ok(Microphone {
                id: path.split('#').nth(2).unwrap_or_default().to_owned(),
                name: device.Name()?.to_string(),
            })
        })
        .collect()
}

struct Tuning {
    /// 0 to 100.
    sensitivity: AtomicU32,
    /// The longest pause between claps that belong together, in milliseconds.
    gap: AtomicU32,
}

pub struct Ear {
    pub microphone: String,
    stop: Arc<AtomicBool>,
    tuning: Arc<Tuning>,
    thread: Option<JoinHandle<()>>,
}

impl Ear {
    /// Listens until it is dropped.
    pub fn start(
        microphone: String,
        sensitivity: u8,
        gap: u32,
        on_heard: impl Fn(Heard) + Send + 'static,
    ) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let tuning = Arc::new(Tuning {
            sensitivity: AtomicU32::new(sensitivity.into()),
            gap: AtomicU32::new(gap),
        });
        let (stopped, tuned) = (stop.clone(), tuning.clone());
        let wanted = microphone.clone();
        let thread = thread::spawn(move || {
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            while !stopped.load(Ordering::Relaxed) {
                if listen(&wanted, &stopped, &tuned, &on_heard).is_err() {
                    on_heard(Heard::Failed);
                    thread::park_timeout(RETRY);
                }
            }
        });
        Self {
            microphone,
            stop,
            tuning,
            thread: Some(thread),
        }
    }

    pub fn tune(&self, sensitivity: u8, gap: u32) {
        self.tuning
            .sensitivity
            .store(sensitivity.into(), Ordering::Relaxed);
        self.tuning.gap.store(gap, Ordering::Relaxed);
    }
}

impl Drop for Ear {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            thread.thread().unpark();
            let _ = thread.join();
        }
    }
}

fn listen(
    wanted: &str,
    stop: &AtomicBool,
    tuning: &Tuning,
    on_heard: &impl Fn(Heard),
) -> Result<()> {
    let mut detector = Detector::default();
    let mut waiting: Vec<f32> = Vec::new();
    let mut loudest = 0;
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        // An unplugged microphone leaves the one that Windows uses.
        let chosen = devices.GetDevice(&HSTRING::from(wanted));
        let client: IAudioClient = chosen
            .and_then(|microphone| microphone.Activate(CLSCTX_ALL, None))
            .or_else(|_| {
                devices
                    .GetDefaultAudioEndpoint(eCapture, eConsole)?
                    .Activate(CLSCTX_ALL, None)
            })?;
        let format = WAVEFORMATEX {
            wFormatTag: 3, // Float samples.
            nChannels: 1,
            nSamplesPerSec: RATE,
            nAvgBytesPerSec: RATE * 4,
            nBlockAlign: 4,
            wBitsPerSample: 32,
            cbSize: 0,
        };
        client.Initialize(
            AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            2_000_000, // A buffer of 200 milliseconds.
            0,
            &format,
            None,
        )?;
        let capture: IAudioCaptureClient = client.GetService()?;
        client.Start()?;
        while !stop.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(20));
            while capture.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
                    waiting.resize(waiting.len() + frames as usize, 0.0);
                } else {
                    let samples = std::slice::from_raw_parts(data.cast::<f32>(), frames as usize);
                    waiting.extend_from_slice(samples);
                }
                capture.ReleaseBuffer(frames)?;
            }
            let whole = waiting.len() / BLOCK * BLOCK;
            for block in waiting[..whole].chunks(BLOCK) {
                let least = threshold(tuning.sensitivity.load(Ordering::Relaxed));
                detector.gap = tuning.gap.load(Ordering::Relaxed) / BLOCK_MS;
                let (loudness, claps) = detector.hear(block, least);
                loudest = loudest.max(level(loudness));
                if let Some(claps) = claps {
                    on_heard(Heard::Claps(claps));
                }
            }
            waiting.drain(..whole);
            detector.blocks_since_level += (whole / BLOCK) as u32;
            if detector.blocks_since_level * BLOCK_MS >= 80 {
                detector.blocks_since_level = 0;
                on_heard(Heard::Level(std::mem::take(&mut loudest)));
            }
        }
        client.Stop()
    }
}

/// The quietest clap that counts, for a sensitivity from 0 to 100.
fn threshold(sensitivity: u32) -> f32 {
    10f32.powf(-1.2 - 0.02 * sensitivity.min(100) as f32)
}

/// The opposite of `threshold`: a sound passes when its level is above 100 minus the sensitivity.
fn level(loudness: f32) -> u8 {
    (100.0 + (loudness.max(1e-6).log10() + 1.2) / 0.02).clamp(0.0, 100.0) as u8
}

/// All of these count blocks.
const FADED_AFTER: usize = 110 / BLOCK_MS as usize;
/// The part of a sound that shows how much bass it has.
const TONE: usize = 40 / BLOCK_MS as usize;
/// A clap stands out from the sound around it this many times.
const STANDS_OUT: f32 = 7.0;

/// The loudness of one block without the bass, and its energy below 300 Hz and in total.
#[derive(Clone, Copy, Default)]
struct Block {
    loudness: f32,
    low: f32,
    all: f32,
}

#[derive(Default)]
struct Detector {
    last_sample: f32,
    /// Four steps of a low-pass filter.
    filter: [f32; 4],
    /// The usual sound of the room, so music and fans do not set it off.
    around: f32,
    last_block: Block,
    /// A sudden sound from the block before it on. Empty when there is none.
    sudden: Vec<Block>,
    /// What is left of the last sudden sound, so its echo does not count again.
    echo: f32,
    /// Waits for a long sound to end.
    too_long: bool,
    /// The longest pause between claps that belong together.
    gap: u32,
    claps: u8,
    since_clap: u32,
    blocks_since_level: u32,
}

impl Detector {
    /// Returns the loudness of the block, and how many claps there were once no more follow.
    fn hear(&mut self, samples: &[f32], least: f32) -> (f32, Option<u8>) {
        let block = self.measure(samples);
        let loudness = block.loudness;
        let loud = loudness > least.max(self.around * STANDS_OUT).max(self.echo);
        self.since_clap += 1;
        // Halves every 50 milliseconds.
        self.echo *= 0.933;

        if !self.sudden.is_empty() {
            self.sudden.push(block);
            if self.sudden.len() > FADED_AFTER {
                let peak = self.sudden[1..5]
                    .iter()
                    .map(|b| b.loudness)
                    .fold(0.0, f32::max);
                self.echo = peak * 0.3;
                self.too_long = loudness > peak * 0.35;
                if !self.too_long && self.is_clap(peak) {
                    self.claps = self.claps.saturating_add(1);
                    self.since_clap = 0;
                }
                self.sudden.clear();
            }
        } else if loud && !self.too_long {
            self.sudden.extend([self.last_block, block]);
        } else {
            self.too_long &= loud;
            self.around += (loudness - self.around) * 0.02;
        }
        self.last_block = block;

        let done = self.claps > 0 && self.sudden.is_empty() && self.since_clap > self.gap;
        // More than this many quick claps in a row are applause or a noise.
        let claps = done.then(|| std::mem::take(&mut self.claps));
        (loudness, claps.filter(|&claps| claps <= MOST_CLAPS))
    }

    fn measure(&mut self, samples: &[f32]) -> Block {
        let (mut high_energy, mut low, mut all) = (0.0, 0.0, 0.0);
        for &sample in samples {
            // Claps are high, voices and bass are low.
            let high = sample - 0.95 * self.last_sample;
            self.last_sample = sample;
            high_energy += high * high;
            all += sample * sample;
            let mut bass = sample;
            for step in &mut self.filter {
                // Four of these together pass half the energy at 300 Hz.
                *step += (bass - *step) * 0.0863;
                bass = *step;
            }
            low += bass * bass;
        }
        Block {
            loudness: (high_energy / samples.len() as f32).sqrt(),
            low,
            all,
        }
    }

    /// Tells a clap from a knock and a key press. In measurements of all three, a clap was under 11%
    /// bass, was gone within a tenth of a second and faded without getting louder again. Knocks were
    /// mostly bass or rang for longer. Keys clicked a second time when they came back up.
    /// These values were tuned in one room.
    fn is_clap(&self, peak: f32) -> bool {
        let sum = |part: fn(&Block) -> f32| self.sudden[1..TONE + 1].iter().map(part).sum::<f32>();
        let top = 1 + self.sudden[1..5]
            .iter()
            .position(|b| b.loudness == peak)
            .unwrap_or(0);
        // Decibels below the peak, from the peak on.
        let fade: Vec<f32> = self.sudden[top..]
            .iter()
            .map(|b| 20.0 * (peak / b.loudness.max(1e-7)).log10())
            .collect();
        let clicks_again = fade[2..]
            .windows(2)
            .any(|w| w[1] < 15.0 && w[0] - w[1] > 4.0);
        sum(|b| b.low) < 0.14 * sum(|b| b.all)
            && fade[3] < 18.5
            && fade[4..10].iter().sum::<f32>() / 6.0 > 11.0
            && !clicks_again
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detector(gap_ms: u32) -> Detector {
        Detector {
            gap: gap_ms / BLOCK_MS,
            ..Default::default()
        }
    }

    /// Noise that fades with the given half-life in milliseconds, or a steady one.
    fn noise(length_ms: u32, volume: f32, half_life: Option<f32>, seed: &mut u32) -> Vec<f32> {
        (0..length_ms * RATE / 1000)
            .map(|n| {
                *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let random = *seed as f32 / u32::MAX as f32 * 2.0 - 1.0;
                let at = n as f32 * 1000.0 / RATE as f32;
                random * volume * half_life.map_or(1.0, |half| 0.5f32.powf(at / half))
            })
            .collect()
    }

    fn heard(parts: &[(u32, f32, Option<f32>)]) -> Vec<u8> {
        let (mut seed, mut detector) = (7, detector(550));
        let mut sound = noise(1000, 0.002, None, &mut seed);
        for &(length, volume, half_life) in parts {
            sound.extend(noise(length, volume, half_life, &mut seed));
        }
        sound.extend(noise(1000, 0.002, None, &mut seed));
        sound
            .chunks(BLOCK)
            .filter_map(|block| detector.hear(block, threshold(50)).1)
            .collect()
    }

    const CLAP: (u32, f32, Option<f32>) = (300, 0.5, Some(12.0));

    #[test]
    fn counts_claps_in_a_row() {
        assert_eq!(heard(&[CLAP]), [1]);
        assert_eq!(heard(&[CLAP, CLAP]), [2]);
        assert_eq!(heard(&[CLAP, CLAP, CLAP]), [3]);
        assert_eq!(heard(&[CLAP; 4]), [4]);
        assert!(heard(&[CLAP; 5]).is_empty());
        assert_eq!(heard(&[CLAP, (900, 0.002, None), CLAP]), [1, 1]);
    }

    #[test]
    fn ignores_quiet_long_and_busy_sounds() {
        assert!(heard(&[(300, 0.01, Some(20.0))]).is_empty());
        assert!(heard(&[(800, 0.5, None)]).is_empty());
        assert!(heard(&[(200, 0.5, Some(15.0)); 8]).is_empty());
    }

    /// A thud with the given pitch, and a click on top that fades within 3 milliseconds.
    fn thud(pitch: f32, low: f32, click: f32) -> Vec<f32> {
        let click = noise(300, click, Some(3.0), &mut 7);
        let wave = |n: usize| (n as f32 / RATE as f32 * pitch * std::f32::consts::TAU).sin();
        let fade = |n: usize| 0.5f32.powf(n as f32 / 960.0);
        let sound = click.iter().enumerate();
        sound
            .map(|(n, click)| click + low * wave(n) * fade(n))
            .collect()
    }

    #[test]
    fn ignores_knocks_and_keys() {
        for sound in [
            thud(70.0, 0.9, 0.3),
            thud(200.0, 0.9, 0.0),
            thud(120.0, 0.03, 0.15),
            // A key that clicks again when it comes back up.
            [
                noise(60, 0.3, Some(8.0), &mut 7),
                noise(240, 0.2, Some(8.0), &mut 9),
            ]
            .concat(),
        ] {
            let mut detector = detector(550);
            let mut all = noise(1000, 0.002, None, &mut 7);
            all.extend(sound.repeat(2));
            all.extend(noise(1000, 0.002, None, &mut 7));
            let mut blocks = all.chunks(BLOCK);
            assert!(blocks.all(|block| detector.hear(block, threshold(50)).1.is_none()));
        }
    }

    #[test]
    fn the_meter_and_the_sensitivity_share_a_scale() {
        for sensitivity in [10, 50, 90] {
            let edge = threshold(sensitivity);
            assert!((level(edge) as i32 - (100 - sensitivity as i32)).abs() <= 1);
        }
    }

    /// Listens to every microphone at once for 14 seconds and prints the claps, for finding the right one.
    #[test]
    #[ignore]
    fn compares_the_microphones() {
        let ears: Vec<_> = microphones()
            .unwrap()
            .into_iter()
            .map(|m| {
                let (sender, heard) = std::sync::mpsc::channel();
                let ear = Ear::start(m.id, 67, 550, move |sound| drop(sender.send(sound)));
                (m.name, ear, heard)
            })
            .collect();
        thread::sleep(Duration::from_secs(14));
        for (name, ear, heard) in ears {
            drop(ear);
            let (mut levels, mut claps, mut failed) = (vec![], vec![], 0);
            for sound in heard {
                match sound {
                    Heard::Level(level) => levels.push(level),
                    Heard::Claps(count) => claps.push(count),
                    Heard::Failed => failed += 1,
                }
            }
            levels.sort();
            let middle = levels.get(levels.len() / 2);
            println!("{name}: claps {claps:?}, usual level {middle:?}, loudest {:?}, over 33: {}, failed {failed}", levels.last(), levels.iter().filter(|&&l| l > 33).count());
        }
    }

    /// Prints what the default microphone hears for 3 seconds.
    #[test]
    #[ignore]
    fn hears_the_microphone() {
        let (sender, heard) = std::sync::mpsc::channel();
        let ear = Ear::start(String::new(), 50, 550, move |sound| {
            let _ = sender.send(match sound {
                Heard::Level(level) => format!("{level}"),
                Heard::Claps(claps) => format!("{claps} claps"),
                Heard::Failed => "failed".into(),
            });
        });
        thread::sleep(Duration::from_secs(3));
        drop(ear);
        println!("{:?}", heard.iter().collect::<Vec<_>>());
    }
}
