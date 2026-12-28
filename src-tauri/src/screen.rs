//! Watches the colors on a screen, scaled down to a few dozen pixels. Nothing is kept or sent.

use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, Weak,
    },
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::{Interface, Result},
    Win32::{
        Foundation::{E_FAIL, HMODULE},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_UNKNOWN,
            Direct3D11::*,
            Dxgi::{Common::*, *},
        },
    },
};

const EVERY: Duration = Duration::from_millis(33);
/// The picture is halved until it is about this wide.
const SMALL: u32 = 48;

/// A screen, scaled down.
#[derive(Clone, Default)]
pub struct Picture {
    width: usize,
    height: usize,
    pixels: Vec<[f32; 3]>,
}

impl Picture {
    /// The average color of a part, with sides from 0 to 1. Bright and strong colors count more, so
    /// black bars and gray areas do not wash it out. Channels run from 0 to 1.
    pub fn average(&self, [left, top, right, bottom]: [f32; 4]) -> [f32; 3] {
        let range = |from: f32, to: f32, size: usize| {
            let first = ((from * size as f32) as usize).min(size.saturating_sub(1));
            first..((to * size as f32).ceil() as usize).clamp(first + 1, size.max(first + 1))
        };
        let (mut sum, mut total) = ([0.0; 3], 0.0);
        for y in range(top, bottom, self.height) {
            for x in range(left, right, self.width) {
                let Some(pixel) = self.pixels.get(y * self.width + x) else {
                    continue;
                };
                let most = pixel.iter().copied().fold(0.0, f32::max);
                let least = pixel.iter().copied().fold(1.0, f32::min);
                let weight = 0.1 + most + 2.0 * (most - least);
                for (sum, value) in sum.iter_mut().zip(pixel) {
                    *sum += value * weight;
                }
                total += weight;
            }
        }
        sum.map(|value| if total > 0.0 { value / total } else { 0.0 })
    }
}

/// One shared view of a screen for all lights that follow it.
pub struct Screen {
    name: String,
    picture: Arc<Mutex<Option<Picture>>>,
    stop: Arc<AtomicBool>,
}

static OPEN: Mutex<Vec<Weak<Screen>>> = Mutex::new(Vec::new());

impl Screen {
    /// `name` comes from `monitors`. An empty or unknown one means the main screen.
    pub fn open(name: &str) -> Arc<Self> {
        let mut open = OPEN.lock().unwrap();
        open.retain(|screen| screen.strong_count() > 0);
        if let Some(screen) = open
            .iter()
            .filter_map(Weak::upgrade)
            .find(|s| s.name == name)
        {
            return screen;
        }
        let picture = Arc::new(Mutex::new(None));
        let stop = Arc::new(AtomicBool::new(false));
        let (seen, stopped, wanted) = (picture.clone(), stop.clone(), name.to_owned());
        thread::spawn(move || {
            while !stopped.load(Ordering::Relaxed) {
                // Fails when the resolution changes, a game takes the screen, or Windows is locked.
                if watch(&wanted, &stopped, &seen).is_err() {
                    thread::sleep(Duration::from_millis(500));
                }
            }
        });
        let screen = Arc::new(Self {
            name: name.into(),
            picture,
            stop,
        });
        open.push(Arc::downgrade(&screen));
        screen
    }

    /// Nothing until Windows has given the first picture.
    pub fn picture(&self) -> Option<Picture> {
        self.picture.lock().unwrap().clone()
    }
}

impl Drop for Screen {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

#[derive(Serialize)]
pub struct Monitor {
    id: String,
    name: String,
}

fn outputs() -> Result<Vec<(IDXGIAdapter1, IDXGIOutput, DXGI_OUTPUT_DESC)>> {
    let mut found = Vec::new();
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        for a in 0.. {
            let Ok(adapter) = factory.EnumAdapters1(a) else {
                break;
            };
            for o in 0.. {
                let Ok(output) = adapter.EnumOutputs(o) else {
                    break;
                };
                let about = output.GetDesc()?;
                if about.AttachedToDesktop.as_bool() {
                    found.push((adapter.clone(), output, about));
                }
            }
        }
    }
    // The main screen starts at the zero point of the desktop.
    found.sort_by_key(|(_, _, about)| {
        let area = about.DesktopCoordinates;
        (area.left != 0 || area.top != 0, area.left)
    });
    Ok(found)
}

fn id_of(about: &DXGI_OUTPUT_DESC) -> String {
    String::from_utf16_lossy(&about.DeviceName)
        .trim_end_matches('\0')
        .into()
}

/// The main screen first.
pub fn monitors() -> Result<Vec<Monitor>> {
    let list = outputs()?;
    Ok(list
        .iter()
        .enumerate()
        .map(|(index, (_, _, about))| {
            let area = about.DesktopCoordinates;
            let size = format!("{} x {}", area.right - area.left, area.bottom - area.top);
            Monitor {
                id: id_of(about),
                name: format!("Screen {} ({size})", index + 1),
            }
        })
        .collect())
}

fn watch(name: &str, stop: &AtomicBool, seen: &Mutex<Option<Picture>>) -> Result<()> {
    unsafe {
        let mut all = outputs()?;
        if all.is_empty() {
            return Err(E_FAIL.into());
        }
        let at = all
            .iter()
            .position(|(_, _, about)| id_of(about) == name)
            .unwrap_or(0);
        let (adapter, output, _) = all.swap_remove(at);
        let (mut device, mut context) = (None, None);
        D3D11CreateDevice(
            &adapter,
            D3D_DRIVER_TYPE_UNKNOWN,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )?;
        let (device, context) = (device.ok_or(E_FAIL)?, context.ok_or(E_FAIL)?);
        let copy = output.cast::<IDXGIOutput1>()?.DuplicateOutput(&device)?;
        let about = copy.GetDesc();
        let (width, height) = (about.ModeDesc.Width, about.ModeDesc.Height);

        // The graphics card scales the picture down, so only a tiny one has to be read.
        let level = (width.max(height) / SMALL).max(1).ilog2();
        let mut shape = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: level + 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_SHADER_RESOURCE.0 | D3D11_BIND_RENDER_TARGET.0) as u32,
            CPUAccessFlags: 0,
            MiscFlags: D3D11_RESOURCE_MISC_GENERATE_MIPS.0 as u32,
        };
        let mut scaled = None;
        device.CreateTexture2D(&shape, None, Some(&mut scaled))?;
        let scaled = scaled.ok_or(E_FAIL)?;
        let mut view = None;
        device.CreateShaderResourceView(&scaled, None, Some(&mut view))?;
        let view = view.ok_or(E_FAIL)?;
        shape.Width = (width >> level).max(1);
        shape.Height = (height >> level).max(1);
        shape.MipLevels = 1;
        shape.Usage = D3D11_USAGE_STAGING;
        shape.BindFlags = 0;
        shape.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        shape.MiscFlags = 0;
        let mut small = None;
        device.CreateTexture2D(&shape, None, Some(&mut small))?;
        let small = small.ok_or(E_FAIL)?;

        while !stop.load(Ordering::Relaxed) {
            let start = Instant::now();
            let mut frame = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource = None;
            match copy.AcquireNextFrame(200, &mut frame, &mut resource) {
                Ok(()) => {}
                // Nothing on the screen moved.
                Err(error) if error.code() == DXGI_ERROR_WAIT_TIMEOUT => continue,
                Err(error) => return Err(error),
            }
            // Zero when only the pointer moved.
            if let (Some(resource), true) = (resource, frame.LastPresentTime != 0) {
                let texture: ID3D11Texture2D = resource.cast()?;
                context.CopySubresourceRegion(&scaled, 0, 0, 0, 0, &texture, 0, None);
                context.GenerateMips(&view);
                context.CopySubresourceRegion(&small, 0, 0, 0, 0, &scaled, level, None);
                let mut map = D3D11_MAPPED_SUBRESOURCE::default();
                context.Map(&small, 0, D3D11_MAP_READ, 0, Some(&mut map))?;
                let picture = upright(
                    shape.Width as usize,
                    shape.Height as usize,
                    about.Rotation,
                    |x, y| {
                        let row = map
                            .pData
                            .cast::<u8>()
                            .add(y * map.RowPitch as usize + x * 4);
                        [2, 1, 0].map(|channel| *row.add(channel) as f32 / 255.0)
                    },
                );
                context.Unmap(&small, 0);
                *seen.lock().unwrap() = Some(picture);
            }
            copy.ReleaseFrame()?;
            thread::sleep(EVERY.saturating_sub(start.elapsed()));
        }
    }
    Ok(())
}

/// Windows gives the picture as the panel is built, also when the screen stands on its side.
fn upright(
    width: usize,
    height: usize,
    rotation: DXGI_MODE_ROTATION,
    pixel: impl Fn(usize, usize) -> [f32; 3],
) -> Picture {
    let sideways = matches!(
        rotation,
        DXGI_MODE_ROTATION_ROTATE90 | DXGI_MODE_ROTATION_ROTATE270
    );
    let (w, h) = if sideways {
        (height, width)
    } else {
        (width, height)
    };
    let pixels = (0..w * h)
        .map(|at| {
            let (x, y) = (at % w, at / w);
            match rotation {
                DXGI_MODE_ROTATION_ROTATE90 => pixel(y, w - 1 - x),
                DXGI_MODE_ROTATION_ROTATE180 => pixel(w - 1 - x, h - 1 - y),
                DXGI_MODE_ROTATION_ROTATE270 => pixel(h - 1 - y, x),
                _ => pixel(x, y),
            }
        })
        .collect();
    Picture {
        width: w,
        height: h,
        pixels,
    }
}

#[cfg(test)]
impl Picture {
    pub fn of(width: usize, height: usize, pixel: impl Fn(usize, usize) -> [f32; 3]) -> Self {
        upright(width, height, DXGI_MODE_ROTATION_IDENTITY, pixel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn averages_the_right_part_and_prefers_strong_colors() {
        // Red on the left, blue on the right, black bars above and below.
        let film = Picture::of(16, 9, |x, y| match (x < 8, (2..7).contains(&y)) {
            (_, false) => [0.0; 3],
            (true, _) => [1.0, 0.0, 0.0],
            (false, _) => [0.0, 0.0, 1.0],
        });
        let [r, _, b] = film.average([0.0, 0.0, 0.3, 1.0]);
        assert!(r > 0.9 && b == 0.0);
        let [r, _, b] = film.average([0.0, 0.0, 1.0, 1.0]);
        assert!((r - b).abs() < 0.01 && r > 0.4);
        assert_eq!(film.average([0.99, 0.0, 1.0, 0.0]), [0.0; 3]);
        assert_eq!(Picture::default().average([0.0, 0.0, 1.0, 1.0]), [0.0; 3]);
    }

    #[test]
    fn a_screen_on_its_side_is_turned_upright() {
        // Its panel is 3 wide and 2 high, so the desktop is 2 wide and 3 high.
        let panel = |x: usize, y: usize| [(x + y * 3) as f32; 3];
        let read = |rotation| {
            let picture = upright(3, 2, rotation, panel);
            assert_eq!((picture.width, picture.height), (2, 3));
            picture
                .pixels
                .iter()
                .map(|p| p[0] as u8)
                .collect::<Vec<_>>()
        };
        assert_eq!(read(DXGI_MODE_ROTATION_ROTATE90), [3, 0, 4, 1, 5, 2]);
        assert_eq!(read(DXGI_MODE_ROTATION_ROTATE270), [2, 5, 1, 4, 0, 3]);
    }

    /// Prints the colors of every screen and how long the first one takes.
    #[test]
    #[ignore]
    fn sees_the_screens() {
        for monitor in monitors().unwrap() {
            let (start, screen) = (Instant::now(), Screen::open(&monitor.id));
            while screen.picture().is_none() && start.elapsed() < Duration::from_secs(3) {
                thread::sleep(Duration::from_millis(5));
            }
            let picture = screen.picture().expect("no picture");
            println!(
                "{} {}: {}x{} in {:?}, {:.2?}",
                monitor.id,
                monitor.name,
                picture.width,
                picture.height,
                start.elapsed(),
                picture.average([0.0, 0.0, 1.0, 1.0])
            );
        }
    }
}
