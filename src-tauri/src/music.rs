//! Listens to what the computer plays. Nothing is recorded, kept or sent.

use std::{
    f32::consts::TAU,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, Weak,
    },
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::Result,
    Win32::{
        Media::Audio::*,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED,
        },
    },
};

const RATE: u32 = 48_000;
/// 10 milliseconds.
const BLOCK: usize = 480;
pub const BANDS: usize = 16;
const LOWEST: f32 = 45.0;
const HIGHEST: f32 = 11_000.0;
/// The bands of a bass drum.
const BASS: usize = 3;
/// Blocks between beats, which keeps flashes under three a second.
const BEAT_GAP: u32 = 34;
/// Quieter than this is silence.
const SILENCE: f32 = 0.0008;

/// All values run from 0 to 1, where 1 is the loudest of the last seconds.
#[derive(Clone, Copy, Default)]
pub struct Levels {
    /// From the lowest sounds to the highest.
    pub bands: [f32; BANDS],
    pub bass: f32,
    pub all: f32,
    /// Counts up with each beat.
    pub beats: u32,
}

/// One shared ear for all lights that follow the music. It closes with the last of them.
pub struct Music {
    levels: Arc<Mutex<(Levels, Instant)>>,
    stop: Arc<AtomicBool>,
}

static OPEN: Mutex<Weak<Music>> = Mutex::new(Weak::new());

impl Music {
    pub fn open() -> Arc<Self> {
        let mut open = OPEN.lock().unwrap();
        if let Some(music) = open.upgrade() {
            return music;
        }
        let levels = Arc::new(Mutex::new((Levels::default(), Instant::now())));
        let stop = Arc::new(AtomicBool::new(false));
        let (heard, stopped) = (levels.clone(), stop.clone());
        thread::spawn(move || {
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            let mut analyzer = Analyzer::default();
            while !stopped.load(Ordering::Relaxed) {
                // Ends without an error when Windows plays through something else.
                if listen(&stopped, &mut analyzer, &heard).is_err() {
                    thread::sleep(Duration::from_millis(500));
                }
            }
        });
        let music = Arc::new(Self { levels, stop });
        *open = Arc::downgrade(&music);
        music
    }

    pub fn levels(&self) -> Levels {
        let (mut levels, at) = *self.levels.lock().unwrap();
        // Windows sends nothing at all while nothing plays.
        let fade = 0.5f32.powf((at.elapsed().as_secs_f32() - 0.1).max(0.0) / 0.12);
        for level in levels.bands.iter_mut() {
            *level *= fade;
        }
        levels.bass *= fade;
        levels.all *= fade;
        levels
    }
}

impl Drop for Music {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

fn listen(
    stop: &AtomicBool,
    analyzer: &mut Analyzer,
    heard: &Mutex<(Levels, Instant)>,
) -> Result<()> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let current = || -> Result<(IMMDevice, String)> {
            let device = devices.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let id = device.GetId()?;
            let name = id.to_string().unwrap_or_default();
            CoTaskMemFree(Some(id.0 as *const _));
            Ok((device, name))
        };
        let (device, name) = current()?;
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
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
            AUDCLNT_STREAMFLAGS_LOOPBACK
                | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            2_000_000, // A buffer of 200 milliseconds.
            0,
            &format,
            None,
        )?;
        let capture: IAudioCaptureClient = client.GetService()?;
        client.Start()?;
        let mut waiting: Vec<f32> = Vec::new();
        let mut looked = Instant::now();
        while !stop.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(10));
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
            if whole > 0 {
                for block in waiting[..whole].chunks(BLOCK) {
                    analyzer.hear(block);
                }
                waiting.drain(..whole);
                *heard.lock().unwrap() = (analyzer.levels, Instant::now());
            }
            if looked.elapsed() > Duration::from_secs(2) {
                looked = Instant::now();
                if current()?.1 != name {
                    break;
                }
            }
        }
        client.Stop()
    }
}

/// Lets one band of pitches through.
#[derive(Clone, Copy)]
struct Filter {
    gain: f32,
    a1: f32,
    a2: f32,
    x: [f32; 2],
    y: [f32; 2],
}

impl Filter {
    fn new(pitch: f32) -> Self {
        let turn = TAU * pitch / RATE as f32;
        // Neighbors overlap a little, so no pitch falls between two bands.
        let alpha = turn.sin() / (2.0 * 2.2);
        Self {
            gain: alpha / (1.0 + alpha),
            a1: -2.0 * turn.cos() / (1.0 + alpha),
            a2: (1.0 - alpha) / (1.0 + alpha),
            x: [0.0; 2],
            y: [0.0; 2],
        }
    }

    fn pass(&mut self, sample: f32) -> f32 {
        let out = self.gain * (sample - self.x[1]) - self.a1 * self.y[0] - self.a2 * self.y[1];
        self.x = [sample, self.x[0]];
        self.y = [out, self.y[0]];
        out
    }
}

/// Turns loudness into a share of the loudest of the last seconds, so quiet music works too.
#[derive(Clone, Copy, Default)]
struct Meter {
    most: f32,
    level: f32,
}

impl Meter {
    fn next(&mut self, loudness: f32, floor: f32) -> f32 {
        // Halves in about 7 seconds.
        self.most = (self.most * 0.999).max(loudness).max(floor);
        let now = (loudness / self.most).powf(0.8);
        // Up at once, and down to half in about 80 milliseconds.
        self.level = now.max(self.level * 0.917);
        self.level
    }
}

struct Analyzer {
    /// Two in a row for each band, or a loud tone would light up its neighbors too.
    filters: [[Filter; 2]; BANDS],
    meters: [Meter; BANDS],
    all: Meter,
    bass: Meter,
    /// The usual bass, which a beat stands out from.
    around: f32,
    since_beat: u32,
    levels: Levels,
}

impl Default for Analyzer {
    fn default() -> Self {
        let step = (HIGHEST / LOWEST).powf(1.0 / (BANDS - 1) as f32);
        Self {
            filters: std::array::from_fn(|band| [Filter::new(LOWEST * step.powi(band as i32)); 2]),
            meters: Default::default(),
            all: Meter::default(),
            bass: Meter::default(),
            around: 0.0,
            since_beat: BEAT_GAP,
            levels: Levels::default(),
        }
    }
}

impl Analyzer {
    fn hear(&mut self, samples: &[f32]) {
        let loudness = |sum: f32| (sum / samples.len() as f32).sqrt();
        let mut bands = [0.0; BANDS];
        for ([first, second], sum) in self.filters.iter_mut().zip(&mut bands) {
            for &sample in samples {
                let out = second.pass(first.pass(sample));
                *sum += out * out;
            }
        }
        self.levels.all = self
            .all
            .next(loudness(samples.iter().map(|s| s * s).sum()), SILENCE * 4.0);
        // A band that is nearly empty must not look as strong as the others.
        let floor = SILENCE.max(self.all.most * 0.04);
        for (band, meter) in self.meters.iter_mut().enumerate() {
            self.levels.bands[band] = meter.next(loudness(bands[band]), floor);
        }
        let bass = loudness(bands[..BASS].iter().sum());
        self.levels.bass = self.bass.next(bass, floor);

        self.since_beat += 1;
        if bass > floor && bass > self.around * 1.5 && self.since_beat >= BEAT_GAP {
            self.since_beat = 0;
            self.levels.beats = self.levels.beats.wrapping_add(1);
        }
        self.around += (bass - self.around) * 0.04;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(pitch: f32, volume: f32, blocks: usize) -> Vec<f32> {
        (0..blocks * BLOCK)
            .map(|n| (n as f32 / RATE as f32 * pitch * TAU).sin() * volume)
            .collect()
    }

    fn hear(analyzer: &mut Analyzer, sound: &[f32]) {
        sound.chunks(BLOCK).for_each(|block| analyzer.hear(block));
    }

    #[test]
    fn a_tone_shows_up_in_its_own_band_even_when_it_is_quiet() {
        let step = (HIGHEST / LOWEST).powf(1.0 / (BANDS - 1) as f32);
        for (band, volume) in [(1, 0.5), (8, 0.02), (14, 0.5)] {
            let mut analyzer = Analyzer::default();
            hear(&mut analyzer, &tone(LOWEST * step.powi(band), volume, 60));
            let Levels { bands, .. } = analyzer.levels;
            assert!(bands[band as usize] > 0.8, "{bands:?}");
            assert!(bands[(band as usize + 6) % BANDS] < 0.4, "{bands:?}");
        }
    }

    #[test]
    fn counts_drum_beats_but_never_more_than_three_a_second() {
        for (pause, expected) in [(45, 8..=8), (5, 2..=3)] {
            let mut analyzer = Analyzer::default();
            for _ in 0..8 {
                hear(&mut analyzer, &tone(60.0, 0.6, 5));
                hear(&mut analyzer, &vec![0.0; pause * BLOCK]);
            }
            let beats = analyzer.levels.beats as usize;
            assert!(expected.contains(&beats), "{beats}");
        }
    }

    #[test]
    fn silence_stays_dark() {
        let mut analyzer = Analyzer::default();
        hear(&mut analyzer, &tone(100.0, 0.00005, 200));
        assert!(analyzer.levels.all < 0.1 && analyzer.levels.beats == 0);
    }

    /// Prints what the computer plays for 3 seconds.
    #[test]
    #[ignore]
    fn hears_the_computer() {
        let music = Music::open();
        for _ in 0..30 {
            thread::sleep(Duration::from_millis(100));
            let levels = music.levels();
            println!(
                "{:.2} bass {:.2} beats {} {:.1?}",
                levels.all, levels.bass, levels.beats, levels.bands
            );
        }
    }
}
