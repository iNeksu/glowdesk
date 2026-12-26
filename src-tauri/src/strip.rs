//! LED strips. Their controllers need no pairing and never report their state.

use crate::{
    ble,
    controllers::{candidates, Controller},
    Abilities, Connected, Event, Update,
};
use std::{
    sync::{
        mpsc::{self, RecvTimeoutError, Sender},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::{Result, GUID},
    Devices::Bluetooth::{
        BluetoothLEDevice, BluetoothLEPreferredConnectionParameters,
        BluetoothLEPreferredConnectionParametersRequest, GenericAttributeProfile::*,
    },
};

/// Controllers drop commands that arrive faster than this.
const PAUSE: Duration = Duration::from_millis(40);

const GENERIC_ACCESS: GUID = GUID::from_u128(0x00001800_0000_1000_8000_00805f9b34fb);
const DEVICE_NAME: GUID = GUID::from_u128(0x00002a00_0000_1000_8000_00805f9b34fb);

pub struct Strip {
    controller: &'static Controller,
    device: BluetoothLEDevice,
    service: GattDeviceService,
    command: GattCharacteristic,
    disconnected_token: i64,
    /// Asks for a faster connection, for smooth effects. Windows 10 does not have this.
    _fast: Option<BluetoothLEPreferredConnectionParametersRequest>,
    /// What was sent so far, because some commands need the whole state.
    current: Mutex<Update>,
    /// Dropping it stops the keep-alive thread.
    _alive: Option<Sender<()>>,
}

impl Strip {
    /// Returns `None` when the device does not take commands Glowdesk knows.
    pub fn connect(
        address: u64,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<Option<Self>> {
        let (device, name) = ble::open(address)?;
        let result = device.GetGattServicesAsync()?.get()?;
        ble::check(result.Status()?)?;
        let services: Vec<_> = result.Services()?.into_iter().collect();
        let found = candidates(&name).find_map(|controller| {
            services.iter().find_map(|service| {
                let command = ble::characteristic(service, controller.characteristic).ok()?;
                Some((controller, service.clone(), command))
            })
        });
        let Some((controller, service, command)) = found else {
            device.Close()?;
            return Ok(None);
        };
        service.Session()?.SetMaintainConnection(true)?;
        let disconnected_token =
            ble::on_disconnect(&device, move || on_event(Event::Disconnected))?;
        let _alive = controller
            .keep_alive()
            .map(|packet| keep_alive(command.clone(), packet));
        let fast = BluetoothLEPreferredConnectionParameters::ThroughputOptimized()
            .and_then(|fast| device.RequestPreferredConnectionParameters(&fast))
            .ok();
        let current = Mutex::default();
        Ok(Some(Self {
            controller,
            device,
            service,
            command,
            disconnected_token,
            _fast: fast,
            current,
            _alive,
        }))
    }

    pub fn describe(&self) -> Connected {
        Connected {
            name: None,
            light: Update::default(),
            mirek_range: [153, 500],
            points: 1,
            counts: "",
            modes: self.controller.modes,
            effects: self
                .controller
                .effects
                .clone()
                .into_iter()
                .flatten()
                .collect(),
        }
    }

    pub fn write(&self, update: &Update) -> Result<()> {
        self.stream(update)?;
        thread::sleep(PAUSE);
        Ok(())
    }

    /// Writes are only queued, but a read is answered after everything before it went out.
    pub fn check(&self, brightness: u8) -> Result<Abilities> {
        const WRITES: u32 = 20;
        let readable = if self
            .command
            .CharacteristicProperties()?
            .contains(GattCharacteristicProperties::Read)
        {
            self.command.clone()
        } else {
            ble::characteristic(&ble::service(&self.device, GENERIC_ACCESS)?, DEVICE_NAME)?
        };
        // The faster connection takes a moment to start after connecting.
        for _ in 0..20 {
            if self.radio_ms().is_none_or(|ms| ms <= 15.0) {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        ble::read(&readable)?;
        let start = Instant::now();
        ble::read(&readable)?;
        let alone = start.elapsed();

        let mut current = self.current.lock().unwrap();
        current.brightness = Some(brightness);
        let update = Update {
            brightness: Some(brightness),
            ..Default::default()
        };
        let packets = self.controller.commands(&update, &current);
        let Some(packet) = packets.first() else {
            return Err(ble::fail("This controller has no harmless command."));
        };
        let start = Instant::now();
        for _ in 0..WRITES {
            send(&self.command, packet)?;
        }
        ble::read(&readable)?;
        let each = start.elapsed().saturating_sub(alone).as_millis() as u32 / WRITES;
        Ok(Abilities {
            interval: steady_interval(each, self.radio_ms()),
            fades: false,
        })
    }

    /// Milliseconds between the moments the radio sends. Windows 10 does not tell.
    fn radio_ms(&self) -> Option<f32> {
        let interval = self
            .device
            .GetConnectionParameters()
            .ok()?
            .ConnectionInterval()
            .ok()?;
        (interval > 0).then_some(interval as f32 * 1.25)
    }

    /// Like `write`, for a caller that keeps its own pace.
    pub fn stream(&self, update: &Update) -> Result<()> {
        let mut current = self.current.lock().unwrap();
        current.brightness = update.brightness.or(current.brightness);
        current.speed = update.speed.or(current.speed);
        if update.rgb.is_some() {
            current.rgb = update.rgb;
            current.effect = None;
        }
        current.effect = update.effect.or(current.effect);
        for (index, packet) in self
            .controller
            .commands(update, &current)
            .iter()
            .enumerate()
        {
            if index > 0 {
                thread::sleep(PAUSE);
            }
            send(&self.command, packet)?;
        }
        Ok(())
    }
}

/// Leaves room to repeat a lost command. A pace that is out of step with the radio
/// would make every few commands arrive late, which shows as a stutter.
fn steady_interval(each: u32, radio_ms: Option<f32>) -> u32 {
    let wanted = (each * 3).clamp(40, 150) as f32;
    let radio = radio_ms.unwrap_or(1.0);
    ((wanted / radio).round().max(1.0) * radio).round() as u32
}

fn send(command: &GattCharacteristic, packet: &[u8]) -> Result<()> {
    let fast = command
        .CharacteristicProperties()?
        .contains(GattCharacteristicProperties::WriteWithoutResponse);
    let option = if fast {
        GattWriteOption::WriteWithoutResponse
    } else {
        GattWriteOption::WriteWithResponse
    };
    ble::write(command, packet, option)
}

fn keep_alive(command: GattCharacteristic, packet: Vec<u8>) -> Sender<()> {
    let (alive, stopped) = mpsc::channel();
    thread::spawn(move || {
        while stopped.recv_timeout(Duration::from_secs(2)) == Err(RecvTimeoutError::Timeout) {
            // A lost connection is reported by the disconnect event.
            let _ = send(&command, &packet);
        }
    });
    alive
}

impl Drop for Strip {
    fn drop(&mut self) {
        let _ = self
            .device
            .RemoveConnectionStatusChanged(self.disconnected_token);
        let _ = self.service.Close();
        let _ = self.device.Close();
    }
}

#[cfg(test)]
mod tests {
    use super::steady_interval;

    #[test]
    fn keeps_in_step_with_the_radio() {
        assert_eq!(steady_interval(16, Some(15.0)), 45);
        assert_eq!(steady_interval(11, Some(15.0)), 45);
        assert_eq!(steady_interval(60, Some(60.0)), 180);
        assert_eq!(steady_interval(16, None), 48);
    }
}
