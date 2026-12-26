//! Bluetooth LE helpers shared by every kind of light.

use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::mpsc::{self, RecvTimeoutError},
    time::{Duration, Instant},
};
use windows::{
    core::{Error, Ref, Result, GUID, HRESULT},
    Devices::Bluetooth::{Advertisement::*, GenericAttributeProfile::*, *},
    Foundation::TypedEventHandler,
    Storage::Streams::{DataReader, DataWriter, IBuffer},
};

/// Signify's 16-bit service id (0xFE0F), present in every Hue advertisement.
const HUE_ADVERTISEMENT: GUID = GUID::from_u128(0x0000fe0f_0000_1000_8000_00805f9b34fb);
const E_FAIL: HRESULT = HRESULT(0x80004005_u32 as i32);

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Hue,
    Strip,
    /// Part of this computer or plugged into it.
    Pc,
}

#[derive(Debug, Clone, Serialize)]
pub struct Found {
    pub id: String,
    pub kind: Kind,
    pub name: String,
    /// dBm, higher is closer.
    pub signal: i16,
    /// Glowdesk recognizes it. Other devices can still be tried by hand.
    pub known: bool,
}

struct Advert {
    address: u64,
    address_type: BluetoothAddressType,
    signal: i16,
    name: String,
    hue: bool,
}

pub fn to_id(address: u64) -> String {
    format!("{address:012X}")
}

pub fn parse_id(id: &str) -> std::result::Result<u64, String> {
    u64::from_str_radix(id, 16).map_err(|_| format!("{id} is not a Bluetooth address."))
}

pub fn fail(message: &str) -> Error {
    Error::new(E_FAIL, message)
}

/// Listens until `stop` returns true or the time runs out.
fn listen(duration: Duration, mut stop: impl FnMut(Advert) -> bool) -> Result<()> {
    let (sender, adverts) = mpsc::channel();
    let watcher = BluetoothLEAdvertisementWatcher::new()?;
    // Active scanning also asks for the scan response, where the names are.
    watcher.SetScanningMode(BluetoothLEScanningMode::Active)?;
    watcher.Received(&TypedEventHandler::new(
        move |_, args: Ref<BluetoothLEAdvertisementReceivedEventArgs>| {
            let args = args.ok()?;
            let advertisement = args.Advertisement()?;
            let _ = sender.send(Advert {
                address: args.BluetoothAddress()?,
                address_type: args.BluetoothAddressType()?,
                signal: args.RawSignalStrengthInDBm()?,
                // Some strips pad their name with spaces.
                name: advertisement
                    .LocalName()?
                    .to_string()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" "),
                hue: advertisement
                    .ServiceUuids()?
                    .into_iter()
                    .any(|id| id == HUE_ADVERTISEMENT),
            });
            Ok(())
        },
    ))?;
    let bluetooth_off =
        |_| fail("Bluetooth is off. Turn it on in Windows settings, then try again.");
    watcher.Start().map_err(bluetooth_off)?;
    let end = Instant::now() + duration;
    while Instant::now() < end {
        match adverts.recv_timeout(Duration::from_millis(250)) {
            Ok(advert) => {
                if stop(advert) {
                    break;
                }
            }
            Err(RecvTimeoutError::Timeout)
                if watcher.Status()? == BluetoothLEAdvertisementWatcherStatus::Aborted =>
            {
                return Err(bluetooth_off(fail("")));
            }
            _ => {}
        }
    }
    watcher.Stop()
}

/// Scans for 8 seconds, which the progress bar in AddLight.tsx also uses.
pub fn nearby(mut on_found: impl FnMut(&Found)) -> Result<()> {
    let mut found = HashMap::<u64, Found>::new();
    listen(Duration::from_secs(8), |advert| {
        let is_new = !found.contains_key(&advert.address);
        let light = found.entry(advert.address).or_insert_with(|| Found {
            id: to_id(advert.address),
            kind: Kind::Strip,
            name: String::new(),
            signal: advert.signal,
            known: false,
        });
        // Names and service ids arrive in separate packets.
        let learned = (advert.hue && light.kind != Kind::Hue)
            || (light.name.is_empty() && !advert.name.is_empty());
        if advert.hue {
            light.kind = Kind::Hue;
        }
        if !advert.name.is_empty() {
            light.name = advert.name;
        }
        light.known = light.kind == Kind::Hue || crate::controllers::is_supported(&light.name);
        // Phones and headphones hide behind random addresses, LED controllers do not.
        let worth_showing = light.known
            || !light.name.is_empty()
            || advert.address_type == BluetoothAddressType::Public;
        if worth_showing && (is_new || learned) {
            on_found(light);
        }
        false
    })
}

/// Opens a device that is advertising right now, and returns the name it advertises.
pub fn open(address: u64) -> Result<(BluetoothLEDevice, String)> {
    let mut address_type = None;
    let mut name = String::new();
    listen(Duration::from_secs(5), |advert| {
        if advert.address == address {
            address_type = Some(advert.address_type);
            name = advert.name;
        }
        address_type.is_some() && !name.is_empty()
    })?;
    let address_type = address_type.ok_or_else(|| fail("The light is out of reach."))?;
    let device = BluetoothLEDevice::FromBluetoothAddressWithBluetoothAddressTypeAsync(
        address,
        address_type,
    )?
    .get()?;
    Ok((device, name))
}

pub fn on_disconnect(
    device: &BluetoothLEDevice,
    notify: impl Fn() + Send + 'static,
) -> Result<i64> {
    device.ConnectionStatusChanged(&TypedEventHandler::new(
        move |device: Ref<BluetoothLEDevice>, _| {
            if device.ok()?.ConnectionStatus()? == BluetoothConnectionStatus::Disconnected {
                notify();
            }
            Ok(())
        },
    ))
}

pub fn characteristic(service: &GattDeviceService, id: GUID) -> Result<GattCharacteristic> {
    let result = service.GetCharacteristicsForUuidAsync(id)?.get()?;
    check(result.Status()?)?;
    result.Characteristics()?.GetAt(0)
}

pub fn service(device: &BluetoothLEDevice, id: GUID) -> Result<GattDeviceService> {
    let result = device.GetGattServicesForUuidAsync(id)?.get()?;
    check(result.Status()?)?;
    result.Services()?.GetAt(0)
}

pub fn read(characteristic: &GattCharacteristic) -> Result<Vec<u8>> {
    let result = characteristic
        .ReadValueWithCacheModeAsync(BluetoothCacheMode::Uncached)?
        .get()?;
    check(result.Status()?)?;
    to_vec(&result.Value()?)
}

pub fn write(
    characteristic: &GattCharacteristic,
    bytes: &[u8],
    option: GattWriteOption,
) -> Result<()> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(bytes)?;
    check(
        characteristic
            .WriteValueWithOptionAsync(&writer.DetachBuffer()?, option)?
            .get()?,
    )
}

pub fn check(status: GattCommunicationStatus) -> Result<()> {
    match status {
        GattCommunicationStatus::Success => Ok(()),
        GattCommunicationStatus::Unreachable => Err(fail("The light is out of reach.")),
        _ => Err(fail("The light rejected the request.")),
    }
}

pub fn to_vec(buffer: &IBuffer) -> Result<Vec<u8>> {
    let mut bytes = vec![0; buffer.Length()? as usize];
    DataReader::FromBuffer(buffer)?.ReadBytes(&mut bytes)?;
    Ok(bytes)
}
