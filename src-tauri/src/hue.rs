//! Philips Hue bulbs over Bluetooth LE.

use crate::{
    ble::{self, characteristic, check, fail, to_id, to_vec},
    Abilities, Connected, Event, Update,
};
use serde::Serialize;
use std::{
    thread::sleep,
    time::{Duration, Instant},
};
use windows::{
    core::{Error, Ref, Result, GUID},
    Devices::{
        Bluetooth::{GenericAttributeProfile::*, *},
        Enumeration::*,
    },
    Foundation::TypedEventHandler,
};

const LIGHT_SERVICE: GUID = GUID::from_u128(0x932c32bd_0000_47a2_835a_a8d455b859dd);
const CAPABILITIES: GUID = GUID::from_u128(0x932c32bd_0001_47a2_835a_a8d455b859dd);
const POWER: GUID = GUID::from_u128(0x932c32bd_0002_47a2_835a_a8d455b859dd);
/// Follows the light during a fade, unlike the brightness in `STATE`.
const LEVEL: GUID = GUID::from_u128(0x932c32bd_0003_47a2_835a_a8d455b859dd);
/// Power, brightness, color and effect in one value, as tag-length-value records.
const STATE: GUID = GUID::from_u128(0x932c32bd_0007_47a2_835a_a8d455b859dd);
const DEVICE_SERVICE: GUID = GUID::from_u128(0x0000fe0f_0000_1000_8000_00805f9b34fb);
const NAME: GUID = GUID::from_u128(0x97fe6561_0003_4f62_86e9_b71ee2da3d22);

const INSUFFICIENT_AUTHENTICATION: u8 = 5;

/// lights.ts looks for this text to tell a missing pairing from an unreachable bulb.
const NOT_LISTED: &str = "Windows does not list this bulb as paired.";

fn records(mut bytes: &[u8]) -> impl Iterator<Item = (u8, &[u8])> {
    std::iter::from_fn(move || {
        let [tag, len, rest @ ..] = bytes else {
            return None;
        };
        let (value, next) = rest.split_at_checked(*len as usize)?;
        bytes = next;
        Some((*tag, value))
    })
}

/// The white range and the effects the bulb supports.
fn capabilities(bytes: &[u8]) -> ([u16; 2], Vec<u8>) {
    let mut range = [153, 500];
    let mut effects = vec![];
    for (tag, value) in records(bytes) {
        match (tag, value) {
            (1, [a, b]) => range[0] = u16::from_le_bytes([*a, *b]),
            (2, [a, b]) => range[1] = u16::from_le_bytes([*a, *b]),
            // One bit per effect number.
            (4, mask) => {
                effects = (1..(mask.len() * 8).min(256))
                    .filter(|n| mask[n / 8] >> (n % 8) & 1 == 1)
                    .map(|n| n as u8)
                    .collect()
            }
            _ => {}
        }
    }
    (range, effects)
}

impl Update {
    fn encode(&self) -> Vec<u8> {
        let mut out = vec![];
        if let Some(on) = self.on {
            out.extend([1, 1, on as u8]);
        }
        if let Some(brightness) = self.brightness {
            out.extend([2, 1, brightness.clamp(1, 254)]);
        }
        if let Some(mirek) = self.mirek {
            out.extend([3, 2]);
            out.extend(mirek.to_le_bytes());
        }
        if let Some([x, y]) = self.xy {
            out.extend([4, 4]);
            out.extend(x.to_le_bytes());
            out.extend(y.to_le_bytes());
        }
        if let Some(fade) = self.fade {
            out.extend([5, 2]);
            out.extend(fade.to_le_bytes());
        }
        if let Some(effect) = self.effect {
            out.extend([6, 1, effect]);
        }
        if let Some(speed) = self.speed {
            out.extend([8, 1, speed]);
        }
        out
    }

    fn decode(bytes: &[u8]) -> Self {
        // The bulb leaves the effect out when none is running.
        let mut update = Self {
            effect: Some(0),
            ..Default::default()
        };
        for (tag, value) in records(bytes) {
            match (tag, value) {
                (1, [on]) => update.on = Some(*on != 0),
                (2, [brightness]) => update.brightness = Some(*brightness),
                (3, [a, b]) => update.mirek = Some(u16::from_le_bytes([*a, *b])),
                (4, [a, b, c, d]) => {
                    update.xy = Some([u16::from_le_bytes([*a, *b]), u16::from_le_bytes([*c, *d])])
                }
                (6, [effect]) => update.effect = Some(*effect),
                (8, [speed]) => update.speed = Some(*speed),
                _ => {}
            }
        }
        update
    }
}

#[derive(Debug, Serialize)]
pub struct Paired {
    id: String,
    name: String,
}

pub struct Bulb {
    device: BluetoothLEDevice,
    service: GattDeviceService,
    state: GattCharacteristic,
    disconnected_token: i64,
    changed_token: i64,
}

impl Bulb {
    /// Returns `None` when the bulb no longer accepts the pairing. A bulb that Windows does not list is
    /// an error, because the list can also be incomplete for a moment after the computer wakes up.
    pub fn connect(
        address: u64,
        on_event: impl Fn(Event) + Send + Clone + 'static,
    ) -> Result<Option<Self>> {
        let (service, device) = find_paired(address)?.ok_or_else(|| fail(NOT_LISTED))?;
        service.Session()?.SetMaintainConnection(true)?;

        let power = characteristic(&service, POWER)?;
        let result = power
            .ReadValueWithCacheModeAsync(BluetoothCacheMode::Uncached)?
            .get()?;
        if result.Status()? == GattCommunicationStatus::ProtocolError
            && result.ProtocolError()?.Value()? == INSUFFICIENT_AUTHENTICATION
        {
            return Ok(None);
        }
        check(result.Status()?)?;

        let state = characteristic(&service, STATE)?;
        let notify = on_event.clone();
        let changed_token = state.ValueChanged(&TypedEventHandler::new(
            move |_, args: Ref<GattValueChangedEventArgs>| {
                notify(Event::Changed(Update::decode(&to_vec(
                    &args.ok()?.CharacteristicValue()?,
                )?)));
                Ok(())
            },
        ))?;
        let subscribe = GattClientCharacteristicConfigurationDescriptorValue::Notify;
        check(
            state
                .WriteClientCharacteristicConfigurationDescriptorAsync(subscribe)?
                .get()?,
        )?;
        let disconnected_token =
            ble::on_disconnect(&device, move || on_event(Event::Disconnected))?;
        Ok(Some(Self {
            device,
            service,
            state,
            disconnected_token,
            changed_token,
        }))
    }

    pub fn describe(&self) -> Result<Connected> {
        let (mirek_range, effects) =
            capabilities(&ble::read(&characteristic(&self.service, CAPABILITIES)?)?);
        let name = String::from_utf8_lossy(&ble::read(&self.name()?)?).into_owned();
        Ok(Connected {
            name: Some(name),
            light: self.read()?,
            mirek_range,
            points: 1,
            counts: "",
            modes: "hue",
            effects,
        })
    }

    pub fn read(&self) -> Result<Update> {
        Ok(Update::decode(&ble::read(&self.state)?))
    }

    pub fn write(&self, update: &Update) -> Result<()> {
        ble::write(
            &self.state,
            &update.encode(),
            GattWriteOption::WriteWithResponse,
        )
    }

    /// Dims the bulb a little for a second to see whether it fades by itself.
    pub fn check(&self) -> Result<Abilities> {
        let power = characteristic(&self.service, POWER)?;
        let start = Instant::now();
        for _ in 0..5 {
            ble::read(&power)?;
        }
        let answer = start.elapsed().as_millis() as u32 / 5;

        let before = self.read()?;
        let from = before.brightness.unwrap_or(254);
        let to = if from > 127 { from - 50 } else { from + 50 };
        self.write(&Update {
            brightness: Some(to),
            fade: Some(10),
            ..Default::default()
        })?;
        sleep(Duration::from_millis(500));
        let level = ble::read(&characteristic(&self.service, LEVEL)?)?
            .first()
            .copied()
            .unwrap_or(to);
        sleep(Duration::from_millis(600));
        self.write(&Update {
            effect: before.effect.filter(|effect| *effect > 0),
            ..before
        })?;
        let fades = level > from.min(to) + 5 && level < from.max(to) - 5;
        Ok(Abilities {
            interval: (answer * 4).clamp(200, 600),
            fades,
        })
    }

    pub fn rename(&self, name: &str) -> Result<()> {
        let name = name.trim();
        if name.is_empty() || name.len() > 32 {
            return Err(fail(
                "Use a name between 1 and 32 characters. Accented letters count twice.",
            ));
        }
        ble::write(
            &self.name()?,
            name.as_bytes(),
            GattWriteOption::WriteWithResponse,
        )
    }

    fn name(&self) -> Result<GattCharacteristic> {
        characteristic(&ble::service(&self.device, DEVICE_SERVICE)?, NAME)
    }
}

impl Drop for Bulb {
    fn drop(&mut self) {
        let _ = self
            .device
            .RemoveConnectionStatusChanged(self.disconnected_token);
        let _ = self.state.RemoveValueChanged(self.changed_token);
        let _ = self.service.Close();
        let _ = self.device.Close();
    }
}

/// Pairs with a bulb that is in pairing mode, replacing any pairing that stopped working.
pub fn pair(address: u64) -> std::result::Result<(), String> {
    let failed = |e: Error| format!("Windows could not pair with the bulb: {}", e.message());
    let pairing = || ble::open(address)?.0.DeviceInformation()?.Pairing();

    let mut current = pairing().map_err(failed)?;
    if current.IsPaired().map_err(failed)? {
        current
            .UnpairAsync()
            .and_then(|op| op.get())
            .map_err(failed)?;
        current = pairing().map_err(failed)?;
    }
    let status = confirm_pairing(&current).map_err(failed)?;
    if !matches!(
        status,
        DevicePairingResultStatus::Paired | DevicePairingResultStatus::AlreadyPaired
    ) {
        return Err(
            "The bulb refused to pair. Make it discoverable again, then pair right away.".into(),
        );
    }

    // Windows lists the bulb's services a moment after pairing finishes.
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(10) {
        if find_paired(address).map_err(failed)?.is_some() {
            return Ok(());
        }
        sleep(Duration::from_millis(300));
    }
    Err("The bulb paired, but Windows does not list it yet. Scan again in a moment.".into())
}

pub fn unpair(address: u64) -> Result<()> {
    if let Some((_, device)) = find_paired(address)? {
        device
            .DeviceInformation()?
            .Pairing()?
            .UnpairAsync()?
            .get()?;
    }
    Ok(())
}

fn confirm_pairing(pairing: &DeviceInformationPairing) -> Result<DevicePairingResultStatus> {
    let custom = pairing.Custom()?;
    custom.PairingRequested(&TypedEventHandler::new(
        |_, args: Ref<DevicePairingRequestedEventArgs>| args.ok()?.Accept(),
    ))?;
    let level = DevicePairingProtectionLevel::Encryption;
    custom
        .PairWithProtectionLevelAsync(DevicePairingKinds::ConfirmOnly, level)?
        .get()?
        .Status()
}

fn all_paired() -> Result<Vec<(GattDeviceService, BluetoothLEDevice)>> {
    let selector = GattDeviceService::GetDeviceSelectorFromUuid(LIGHT_SERVICE)?;
    let mut bulbs = vec![];
    for info in DeviceInformation::FindAllAsyncAqsFilter(&selector)?.get()? {
        let Ok(service) = GattDeviceService::FromIdAsync(&info.Id()?)?.get() else {
            continue;
        };
        let device = BluetoothLEDevice::FromIdAsync(&service.DeviceId()?)?.get()?;
        if device.DeviceInformation()?.Pairing()?.IsPaired()? {
            bulbs.push((service, device));
        }
    }
    Ok(bulbs)
}

fn find_paired(address: u64) -> Result<Option<(GattDeviceService, BluetoothLEDevice)>> {
    Ok(all_paired()?
        .into_iter()
        .find(|(_, device)| device.BluetoothAddress() == Ok(address)))
}

pub fn paired() -> Result<Vec<Paired>> {
    all_paired()?
        .iter()
        .map(|(_, device)| {
            Ok(Paired {
                id: to_id(device.BluetoothAddress()?),
                name: device.Name()?.to_string(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn decodes_what_a_real_bulb_sent() {
        let bytes = [1, 1, 0, 2, 1, 0xB3, 3, 2, 0xD3, 0];
        let update = Update {
            on: Some(false),
            brightness: Some(179),
            mirek: Some(211),
            effect: Some(0),
            ..Default::default()
        };
        assert_eq!(Update::decode(&bytes), update);
        assert_eq!(
            Update {
                effect: None,
                ..update
            }
            .encode(),
            bytes
        );
    }

    #[test]
    fn decodes_a_running_effect() {
        let bytes = [
            1, 1, 1, 2, 1, 0x44, 4, 4, 0x42, 0x7E, 0x3D, 0x6A, 6, 1, 1, 8, 1, 0x80,
        ];
        let update = Update::decode(&bytes);
        assert_eq!(
            (update.effect, update.speed, update.xy),
            (Some(1), Some(128), Some([0x7E42, 0x6A3D]))
        );
        assert_eq!(update.encode(), bytes);
    }

    #[test]
    fn survives_unknown_and_truncated_records() {
        let update = Update::decode(&[9, 2, 0, 0, 1, 1, 1, 4, 4, 0]);
        assert_eq!(
            update,
            Update {
                on: Some(true),
                effect: Some(0),
                ..Default::default()
            }
        );
    }

    #[test]
    fn reads_what_a_real_bulb_supports() {
        let bytes = [
            0, 1, 3, 1, 2, 0x99, 0, 2, 2, 0xBF, 1, 3, 2, 7, 0, 4, 8, 0x0E, 0xFE, 3, 0, 0, 0, 0, 0,
            6, 2, 1, 0,
        ];
        let effects = vec![1, 2, 3, 9, 10, 11, 12, 13, 14, 15, 16, 17];
        assert_eq!(capabilities(&bytes), ([153, 447], effects));
    }

    #[test]
    fn a_bulb_windows_does_not_list_is_an_error() {
        let error = Bulb::connect(1, |_| {})
            .err()
            .expect("nothing has this address");
        assert_eq!(error.message(), NOT_LISTED);
    }

    /// Needs a paired bulb: `cargo test -- --ignored --nocapture`. Restores the light afterwards.
    #[test]
    #[ignore]
    fn controls_a_real_bulb() {
        let (sender, events) = mpsc::channel();
        let id = paired()
            .unwrap()
            .first()
            .expect("no paired bulb")
            .id
            .clone();
        let bulb = Bulb::connect(ble::parse_id(&id).unwrap(), move |event| {
            if let Event::Changed(update) = event {
                let _ = sender.send(update);
            }
        })
        .unwrap()
        .expect("the bulb needs pairing");
        println!("{:?}", bulb.describe().unwrap());
        let before = bulb.read().unwrap();
        let apply = |update: Update| {
            bulb.write(&update).unwrap();
            sleep(Duration::from_millis(1200));
            bulb.read().unwrap()
        };
        let white = apply(Update {
            on: Some(true),
            brightness: Some(100),
            mirek: Some(400),
            ..Default::default()
        });
        let color = apply(Update {
            brightness: Some(200),
            xy: Some([41942, 21627]),
            ..Default::default()
        });
        let candle = apply(Update {
            effect: Some(1),
            speed: Some(90),
            ..Default::default()
        });
        let color_after_effect = apply(Update {
            xy: Some([41942, 21627]),
            ..Default::default()
        });
        apply(Update {
            effect: Some(2),
            ..Default::default()
        });
        let white_after_effect = apply(Update {
            mirek: Some(300),
            ..Default::default()
        });
        let after = apply(Update {
            effect: None,
            ..before.clone()
        });
        println!("{white:?}\n{color:?}\n{candle:?}\n{color_after_effect:?}\n{white_after_effect:?}\n{after:?}");

        assert_eq!(
            (white.on, white.brightness, white.mirek),
            (Some(true), Some(100), Some(400))
        );
        assert!(color.xy.is_some() && color.brightness == Some(200));
        assert_eq!((candle.effect, candle.speed), (Some(1), Some(90)));
        assert_eq!(
            (color_after_effect.effect, color_after_effect.xy.is_some()),
            (Some(0), true)
        );
        assert_eq!(
            (white_after_effect.effect, white_after_effect.mirek),
            (Some(0), Some(300))
        );
        assert_eq!(after, before);
        assert!(events.try_iter().count() > 0);
    }
}
