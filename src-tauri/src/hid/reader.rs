//! Dedicated HID reader thread: reads reports, forwards raw changes and decoded
//! events to the frontend through a Tauri `Channel`, timestamped with `clock::now_us`.

use super::profile::{AxisId, ButtonId, ControlEvent, ControllerProfile, Decoder};
use crate::clock;
use hidapi::HidDevice;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;

const READ_TIMEOUT_MS: i32 = 50;
const MAX_REPORT_LEN: usize = 256;

/// Messages sent to the frontend. JSON: `{ "type": "buttonDown", "tUs": 123, "button": "green" }`.
#[derive(Serialize, Clone, Debug)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum HidMessage {
    Raw {
        t_us: u64,
        data: Vec<u8>,
    },
    ButtonDown {
        t_us: u64,
        button: ButtonId,
    },
    ButtonUp {
        t_us: u64,
        button: ButtonId,
    },
    Platter {
        t_us: u64,
        value: f64,
    },
    Fader {
        t_us: u64,
        value: f64,
    },
    Knob {
        t_us: u64,
        value: f64,
    },
    /// Sent every second: total reports, reports that differed from the previous one.
    Stats {
        reports_per_sec: u32,
        changed_per_sec: u32,
        report_len: usize,
        decoding: bool,
    },
    Error {
        message: String,
    },
    Closed,
}

/// Profile shared between the command handlers and the reader thread.
/// `version` is bumped on every change so the thread can rebuild its decoder.
#[derive(Default)]
pub struct SharedProfile {
    version: AtomicU64,
    profile: RwLock<Option<ControllerProfile>>,
}

impl SharedProfile {
    pub fn set(&self, profile: Option<ControllerProfile>) {
        *self.profile.write().unwrap_or_else(|e| e.into_inner()) = profile;
        self.version.fetch_add(1, Ordering::SeqCst);
    }

    pub fn get(&self) -> Option<ControllerProfile> {
        self.profile
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn version(&self) -> u64 {
        self.version.load(Ordering::SeqCst)
    }
}

pub struct ReaderHandle {
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

impl ReaderHandle {
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(j) = self.join.take() {
            let _ = j.join();
        }
    }
}

pub struct ReaderConfig {
    pub vendor_id: u16,
    pub product_id: u16,
    /// Forward raw reports (inspector only; off during gameplay).
    pub send_raw: bool,
}

fn event_message(t_us: u64, ev: ControlEvent) -> HidMessage {
    match ev {
        ControlEvent::ButtonDown(button) => HidMessage::ButtonDown { t_us, button },
        ControlEvent::ButtonUp(button) => HidMessage::ButtonUp { t_us, button },
        ControlEvent::Axis(AxisId::Platter, value) => HidMessage::Platter { t_us, value },
        ControlEvent::Axis(AxisId::Fader, value) => HidMessage::Fader { t_us, value },
        ControlEvent::Axis(AxisId::Knob, value) => HidMessage::Knob { t_us, value },
    }
}

/// A profile applies only to the device it was made for.
fn decoder_for(profile: Option<ControllerProfile>, cfg: &ReaderConfig) -> Option<Decoder> {
    profile
        .filter(|p| p.device.vendor_id == cfg.vendor_id && p.device.product_id == cfg.product_id)
        .map(Decoder::new)
}

pub fn spawn(
    device: HidDevice,
    cfg: ReaderConfig,
    shared: Arc<SharedProfile>,
    channel: Channel<HidMessage>,
) -> ReaderHandle {
    let stop = Arc::new(AtomicBool::new(false));
    let stop_flag = stop.clone();
    let join = std::thread::Builder::new()
        .name("hid-reader".into())
        .spawn(move || run(device, cfg, shared, channel, stop_flag))
        .expect("failed to spawn HID reader thread");
    ReaderHandle {
        stop,
        join: Some(join),
    }
}

fn run(
    device: HidDevice,
    cfg: ReaderConfig,
    shared: Arc<SharedProfile>,
    channel: Channel<HidMessage>,
    stop: Arc<AtomicBool>,
) {
    let mut buf = [0u8; MAX_REPORT_LEN];
    let mut prev: Vec<u8> = Vec::new();
    let mut profile_version = shared.version();
    let mut decoder = decoder_for(shared.get(), &cfg);
    let mut stats_at = Instant::now();
    let (mut reports, mut changed) = (0u32, 0u32);

    while !stop.load(Ordering::SeqCst) {
        if shared.version() != profile_version {
            profile_version = shared.version();
            decoder = decoder_for(shared.get(), &cfg);
            prev.clear(); // re-emit the full state with the new profile
        }

        match device.read_timeout(&mut buf, READ_TIMEOUT_MS) {
            Ok(0) => {}
            Ok(n) => {
                let t_us = clock::now_us();
                let report = &buf[..n];
                reports += 1;
                if report != prev.as_slice() {
                    changed += 1;
                    if cfg.send_raw
                        && channel
                            .send(HidMessage::Raw {
                                t_us,
                                data: report.to_vec(),
                            })
                            .is_err()
                    {
                        break; // webview gone
                    }
                    if let Some(d) = decoder.as_mut() {
                        for ev in d.feed(report) {
                            if channel.send(event_message(t_us, ev)).is_err() {
                                return;
                            }
                        }
                    }
                    prev.clear();
                    prev.extend_from_slice(report);
                }
            }
            Err(e) => {
                let _ = channel.send(HidMessage::Error {
                    message: format!("lettura HID fallita (dispositivo scollegato?): {e}"),
                });
                break;
            }
        }

        if stats_at.elapsed() >= Duration::from_secs(1) {
            let msg = HidMessage::Stats {
                reports_per_sec: reports,
                changed_per_sec: changed,
                report_len: prev.len(),
                decoding: decoder.is_some(),
            };
            if channel.send(msg).is_err() {
                break;
            }
            stats_at = Instant::now();
            reports = 0;
            changed = 0;
        }
    }
    let _ = channel.send(HidMessage::Closed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_json_shape() {
        let m = HidMessage::ButtonDown {
            t_us: 5,
            button: ButtonId::Green,
        };
        assert_eq!(
            serde_json::to_string(&m).unwrap(),
            r#"{"type":"buttonDown","tUs":5,"button":"green"}"#
        );
        let s = HidMessage::Stats {
            reports_per_sec: 1,
            changed_per_sec: 1,
            report_len: 27,
            decoding: false,
        };
        assert!(serde_json::to_string(&s)
            .unwrap()
            .contains(r#""reportsPerSec":1"#));
    }
}
