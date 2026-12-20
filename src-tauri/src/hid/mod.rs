//! HID access: device enumeration, the reader thread and profile-based decoding.

pub mod profile;
pub mod reader;

use crate::text::msg;
use hidapi::{DeviceInfo, HidApi};
use reader::{ReaderHandle, SharedProfile};
use serde::Serialize;
use std::sync::{Arc, Mutex};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HidDeviceDto {
    pub path: String,
    pub vendor_id: u16,
    pub product_id: u16,
    pub product: Option<String>,
    pub manufacturer: Option<String>,
    pub serial: Option<String>,
    pub usage_page: u16,
    pub usage: u16,
    pub interface_number: i32,
}

impl From<&DeviceInfo> for HidDeviceDto {
    fn from(d: &DeviceInfo) -> Self {
        Self {
            path: d.path().to_string_lossy().into_owned(),
            vendor_id: d.vendor_id(),
            product_id: d.product_id(),
            product: d.product_string().map(str::to_owned),
            manufacturer: d.manufacturer_string().map(str::to_owned),
            serial: d
                .serial_number()
                .map(str::to_owned)
                .filter(|s| !s.is_empty()),
            usage_page: d.usage_page(),
            usage: d.usage(),
            interface_number: d.interface_number(),
        }
    }
}

/// Turntables that can be open at the same time.
pub const SLOTS: usize = 2;

/// Global HID state managed by Tauri.
#[derive(Default)]
pub struct HidState {
    /// Single `HidApi` instance, created lazily.
    pub api: Mutex<Option<HidApi>>,
    /// One reader for each turntable in use (two players can have one each).
    pub readers: [Mutex<Option<ReaderHandle>>; SLOTS],
    pub profile: Arc<SharedProfile>,
}

impl HidState {
    pub fn with_api<T>(
        &self,
        f: impl FnOnce(&mut HidApi) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut guard = self
            .api
            .lock()
            .map_err(|_| "HID state poisoned".to_string())?;
        if guard.is_none() {
            *guard = Some(HidApi::new().map_err(|e| msg("hidInit", &[&e]))?);
        }
        match guard.as_mut() {
            Some(api) => f(api),
            None => Err(msg("hidUnavailable", &[])),
        }
    }

    /// Slots past the last one have no reader.
    pub fn stop_reader(&self, slot: usize) {
        let reader = self.readers.get(slot);
        let handle = reader.and_then(|r| r.lock().ok()?.take());
        if let Some(h) = handle {
            h.stop();
        }
    }
}
