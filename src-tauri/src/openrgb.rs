//! Lights that the OpenRGB program controls: MSI and ASRock motherboards, memory, graphics cards and
//! more. It has to run with its SDK server on. Speaks version 0 of its protocol, which every OpenRGB
//! since 0.3 understands.

use crate::{
    ble::fail,
    board::{stretch, Rgb, BREAK},
    Event,
};
use std::{
    io::{Read, Write},
    net::{Shutdown, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use windows::core::Result;

pub const PREFIX: &str = "openrgb:";
const ADDRESS: &str = "127.0.0.1:6742";
const TIMEOUT: Duration = Duration::from_secs(2);
const LONGEST_ANSWER: usize = 4 << 20;

const COUNT: u32 = 0;
const DESCRIBE: u32 = 1;
const CLIENT_NAME: u32 = 50;
const LIST_CHANGED: u32 = 100;
const SET_LEDS: u32 = 1050;
const SINGLE_LEDS: u32 = 1100;

#[derive(Debug, PartialEq)]
pub struct Controller {
    pub name: String,
    pub location: String,
    index: u32,
    leds: usize,
}

impl Controller {
    pub fn id(&self) -> String {
        format!("{PREFIX}{}|{}", self.location, self.name)
    }
}

fn open(address: &str) -> Result<TcpStream> {
    // A closed port on this computer would take 2 seconds to refuse.
    let address = address.parse().unwrap();
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(300))
        .map_err(|_| fail("OpenRGB is not running, or its SDK server is off."))?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    stream.set_nodelay(true)?;
    send(&mut stream, 0, CLIENT_NAME, b"Glowdesk\0")?;
    Ok(stream)
}

fn send(stream: &mut impl Write, index: u32, id: u32, body: &[u8]) -> Result<()> {
    let numbers = [index, id, body.len() as u32].map(u32::to_le_bytes);
    stream.write_all(&[b"ORGB", numbers.as_flattened(), body].concat())?;
    Ok(())
}

fn receive(stream: &mut impl Read) -> Result<(u32, Vec<u8>)> {
    let mut header = [0; 16];
    stream.read_exact(&mut header)?;
    let number = |at: usize| u32::from_le_bytes(header[at..at + 4].try_into().unwrap());
    let length = number(12) as usize;
    if &header[..4] != b"ORGB" || length > LONGEST_ANSWER {
        return Err(fail("The answer is not from OpenRGB."));
    }
    let mut body = vec![0; length];
    stream.read_exact(&mut body)?;
    Ok((number(8), body))
}

fn ask(stream: &mut TcpStream, index: u32, id: u32) -> Result<Vec<u8>> {
    send(stream, index, id, &[])?;
    loop {
        let (answered, body) = receive(stream)?;
        if answered == id {
            return Ok(body);
        }
    }
}

fn controllers(stream: &mut TcpStream) -> Result<Vec<Controller>> {
    let count = Reader(&ask(stream, 0, COUNT)?).number().unwrap_or(0);
    let mut found = Vec::new();
    for index in 0..count.min(256) {
        found.extend(describe(&ask(stream, index, DESCRIBE)?, index));
    }
    Ok(found)
}

/// Everything with LEDs. Empty when OpenRGB is not running.
pub fn list() -> Vec<Controller> {
    open(ADDRESS)
        .and_then(|mut stream| controllers(&mut stream))
        .unwrap_or_default()
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, length: usize) -> Option<&'a [u8]> {
        let (start, rest) = self.0.split_at_checked(length)?;
        self.0 = rest;
        Some(start)
    }
    fn number(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }
    fn short(&mut self) -> Option<usize> {
        Some(u16::from_le_bytes(self.take(2)?.try_into().ok()?) as usize)
    }
    fn text(&mut self) -> Option<String> {
        let length = self.short()?;
        let text = String::from_utf8_lossy(self.take(length)?);
        Some(text.trim_end_matches('\0').trim().to_owned())
    }
}

/// Returns `None` for a controller without LEDs, or when the answer is cut short.
fn describe(body: &[u8], index: u32) -> Option<Controller> {
    let mut body = Reader(body);
    body.take(8)?; // The size and the kind of device.
    let name = body.text()?;
    for _ in 0..3 {
        body.text()?; // The description, version and serial number.
    }
    let location = body.text()?;
    let modes = body.short()?;
    body.number()?;
    for _ in 0..modes {
        body.text()?;
        body.take(9 * 4)?;
        let colors = body.short()?;
        body.take(colors * 4)?;
    }
    for _ in 0..body.short()? {
        body.text()?;
        body.take(4 * 4)?;
        let map = body.short()?;
        body.take(map)?;
    }
    let leds = body.short()?;
    (leds > 0).then_some(Controller {
        name,
        location,
        index,
        leds,
    })
}

pub struct OpenRgb {
    stream: Mutex<(TcpStream, Option<Instant>)>,
    index: u32,
    leds: usize,
    closing: Arc<AtomicBool>,
}

impl OpenRgb {
    pub fn connect(id: &str, on_event: impl Fn(Event) + Send + 'static) -> Result<Self> {
        Self::connect_to(ADDRESS, id, on_event)
    }

    fn connect_to(
        address: &str,
        id: &str,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<Self> {
        let mut stream = open(address)?;
        let controller = controllers(&mut stream)?
            .into_iter()
            .find(|controller| controller.id() == id)
            .ok_or_else(|| fail("OpenRGB does not list this device."))?;
        let closing = Arc::new(AtomicBool::new(false));
        let (closed, mut incoming) = (closing.clone(), stream.try_clone()?);
        incoming.set_read_timeout(None)?;
        thread::spawn(move || {
            // The numbers of the devices can change with the list, so find this one again.
            while receive(&mut incoming).is_ok_and(|(id, _)| id != LIST_CHANGED) {}
            if !closed.load(Ordering::Relaxed) {
                on_event(Event::Disconnected);
            }
        });
        Ok(Self {
            stream: Mutex::new((stream, None)),
            index: controller.index,
            leds: controller.leds,
            closing,
        })
    }

    pub fn show(&self, colors: &[Rgb]) -> Result<()> {
        let (stream, last) = &mut *self.stream.lock().unwrap();
        if last.is_none_or(|at| at.elapsed() > BREAK) {
            send(stream, self.index, SINGLE_LEDS, &[])?;
        }
        let mut body = (6 + 4 * self.leds as u32).to_le_bytes().to_vec();
        body.extend((self.leds as u16).to_le_bytes());
        for [red, green, blue] in stretch(colors, self.leds) {
            body.extend([red, green, blue, 0]);
        }
        send(stream, self.index, SET_LEDS, &body)?;
        *last = Some(Instant::now());
        Ok(())
    }
}

impl Drop for OpenRgb {
    fn drop(&mut self) {
        self.closing.store(true, Ordering::Relaxed);
        let _ = self.stream.lock().unwrap().0.shutdown(Shutdown::Both);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, sync::mpsc};

    fn text(text: &str) -> Vec<u8> {
        let length = (text.len() as u16 + 1).to_le_bytes();
        [&length, text.as_bytes(), &[0]].concat()
    }

    fn description(name: &str, leds: u16) -> Vec<u8> {
        let mut body = vec![0; 8];
        for part in [name, "Test", "1", "", "HID: 1"] {
            body.extend(text(part));
        }
        body.extend([1, 0, 0, 0, 0, 0]); // One mode with two colors.
        body.extend(text("Direct"));
        body.extend([0; 9 * 4]);
        body.extend([2, 0]);
        body.extend([0; 8]);
        body.extend([1, 0]); // One zone with a map of 12 bytes.
        body.extend(text("Fans"));
        body.extend([0; 16]);
        body.extend([12, 0]);
        body.extend([0; 12]);
        body.extend(leds.to_le_bytes());
        body
    }

    #[test]
    fn reads_a_description_and_survives_a_broken_one() {
        let whole = description("MSI board", 40);
        let found = describe(&whole, 3).unwrap();
        assert_eq!((found.index, found.leds), (3, 40));
        assert_eq!(found.id(), "openrgb:HID: 1|MSI board");
        assert!(describe(&description("Empty", 0), 0).is_none());
        for length in 0..whole.len() {
            assert!(describe(&whole[..length], 0).is_none());
        }
    }

    #[test]
    fn finds_and_paints_a_device() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = server.local_addr().unwrap().to_string();
        let (sender, packets) = mpsc::channel();
        thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            while let Ok((id, body)) = receive(&mut stream) {
                match id {
                    COUNT => send(&mut stream, 0, COUNT, &[1, 0, 0, 0]).unwrap(),
                    DESCRIBE => send(&mut stream, 0, DESCRIBE, &description("Fans", 2)).unwrap(),
                    SET_LEDS => {
                        sender.send(body).unwrap();
                        send(&mut stream, 0, LIST_CHANGED, &[]).unwrap();
                    }
                    _ => {}
                }
            }
        });
        let (gone, events) = mpsc::channel();
        let device = OpenRgb::connect_to(&address, "openrgb:HID: 1|Fans", move |_| {
            let _ = gone.send(());
        })
        .unwrap();
        device.show(&[[1, 2, 3], [4, 5, 6]]).unwrap();
        assert_eq!(
            packets.recv_timeout(TIMEOUT).unwrap(),
            [14, 0, 0, 0, 2, 0, 1, 2, 3, 0, 4, 5, 6, 0]
        );
        // A new list means that the device has to be found again.
        events.recv_timeout(TIMEOUT).unwrap();
    }
}
