//! Controller profile (mirrors `src/core/controller/profile.ts`) and the report decoder.
//! Decoding uses ONLY the saved profile: no device layout is hard-coded.

use crate::text::msg;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const PROFILE_VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum ButtonId {
    Green,
    Red,
    Blue,
    Euphoria,
    Start,
    Select,
    Ps,
    Up,
    Down,
    Left,
    Right,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum AxisId {
    Platter,
    Fader,
    Knob,
}

/// Pressed when `(report[byte] & mask) == value`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ButtonMapping {
    pub byte: usize,
    pub mask: u8,
    pub value: u8,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum AxisEncoding {
    Unsigned,
    TwosComplement,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AxisMapping {
    pub byte: usize,
    pub width: u8,
    pub little_endian: bool,
    pub bit_mask: u32,
    pub encoding: AxisEncoding,
    pub min: i32,
    pub center: i32,
    pub max: i32,
    /// Endless control (e.g. effects knob): the raw value wraps around.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub wraps: bool,
    /// Jitter filter in raw units (0 = off): smaller changes are ignored and values this
    /// close to min/center/max snap onto them (not for `wraps`). Mirrors `filterAxis` in TS.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub deadband: u32,
}

fn is_zero(v: &u32) -> bool {
    *v == 0
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceId {
    pub vendor_id: u16,
    pub product_id: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub product: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage_page: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<u16>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ControllerProfile {
    pub version: u32,
    pub device: DeviceId,
    #[serde(default)]
    pub buttons: BTreeMap<ButtonId, ButtonMapping>,
    #[serde(default)]
    pub axes: BTreeMap<AxisId, AxisMapping>,
    #[serde(default)]
    pub created_at: String,
    /// Calibration measured by the frontend (`calibration.ts`); kept as-is, not used here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calibration: Option<serde_json::Value>,
}

impl ControllerProfile {
    pub fn validate(&self) -> Result<(), String> {
        if self.version != PROFILE_VERSION {
            return Err(msg("profileVersion", &[&self.version]));
        }
        for (id, a) in &self.axes {
            if a.width != 8 && a.width != 16 {
                return Err(msg("axisWidth", &[&format!("{id:?}")]));
            }
        }
        Ok(())
    }
}

impl ButtonMapping {
    pub fn is_pressed(&self, report: &[u8]) -> bool {
        report
            .get(self.byte)
            .is_some_and(|b| (b & self.mask) == self.value)
    }
}

impl AxisMapping {
    /// Raw (masked, sign-decoded) value, `None` if the report is too short.
    pub fn read_raw(&self, report: &[u8]) -> Option<i32> {
        let raw: u32 = if self.width == 8 {
            *report.get(self.byte)? as u32
        } else {
            let b0 = *report.get(self.byte)? as u32;
            let b1 = *report.get(self.byte + 1)? as u32;
            if self.little_endian {
                b0 | (b1 << 8)
            } else {
                (b0 << 8) | b1
            }
        };
        let raw = raw & self.bit_mask;
        let mut v = raw as i32;
        if self.encoding == AxisEncoding::TwosComplement {
            let bits = self.bit_mask.count_ones();
            if bits > 0 && raw >= 1 << (bits - 1) {
                v -= 1 << bits;
            }
        }
        Some(v)
    }

    /// Piecewise-linear to [-1, 1]: center → 0, max → +1, min → -1 (reversed axes allowed).
    pub fn normalize_signed(&self, raw: i32) -> f64 {
        let d = (raw - self.center) as f64;
        if d == 0.0 {
            return 0.0;
        }
        let to_max = (self.max - self.center) as f64;
        let to_min = (self.min - self.center) as f64;
        let v = if to_max != 0.0 && d.signum() == to_max.signum() {
            d / to_max
        } else if to_min != 0.0 {
            -d / to_min
        } else {
            0.0
        };
        v.clamp(-1.0, 1.0)
    }

    pub fn normalize_unit(&self, raw: i32) -> f64 {
        (self.normalize_signed(raw) + 1.0) / 2.0
    }

    /// Signed step between two readings, the short way round for wrapping axes.
    fn delta(&self, from: i32, to: i32) -> i32 {
        let d = to - from;
        if !self.wraps {
            return d;
        }
        let modulo = self.bit_mask as i32 + 1;
        if d > modulo / 2 {
            d - modulo
        } else if d < -modulo / 2 {
            d + modulo
        } else {
            d
        }
    }

    /// Raw value snapped onto min/center/max when within the deadband.
    pub fn snap(&self, raw: i32) -> i32 {
        let db = self.deadband as i32;
        if db == 0 || self.wraps {
            return raw;
        }
        [self.min, self.center, self.max]
            .into_iter()
            .find(|anchor| (raw - anchor).abs() <= db)
            .unwrap_or(raw)
    }

    /// Jitter filter: the value to emit given the last emitted one, or `None` for noise.
    /// Snapping onto an anchor always emits, so ends and centre are reached exactly.
    pub fn filter(&self, prev: Option<i32>, raw: i32) -> Option<i32> {
        let s = self.snap(raw);
        let Some(prev) = prev else {
            return Some(s);
        };
        if s == prev {
            return None;
        }
        let db = self.deadband as i32;
        if db == 0 || (!self.wraps && (s == self.min || s == self.center || s == self.max)) {
            return Some(s);
        }
        (self.delta(prev, s).abs() > db).then_some(s)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ControlEvent {
    ButtonDown(ButtonId),
    ButtonUp(ButtonId),
    /// Platter: signed velocity in [-1, 1]. Fader/knob: position in [0, 1].
    Axis(AxisId, f64),
}

/// Turns raw reports into change events according to a profile.
pub struct Decoder {
    profile: ControllerProfile,
    pressed: BTreeMap<ButtonId, bool>,
    raw_axes: BTreeMap<AxisId, i32>,
}

impl Decoder {
    pub fn new(profile: ControllerProfile) -> Self {
        Self {
            profile,
            pressed: BTreeMap::new(),
            raw_axes: BTreeMap::new(),
        }
    }

    /// Events for everything that changed since the previous report
    /// (the first report emits every pressed button and every axis value).
    pub fn feed(&mut self, report: &[u8]) -> Vec<ControlEvent> {
        let mut out = Vec::new();
        for (id, m) in &self.profile.buttons {
            if m.byte >= report.len() {
                continue;
            }
            let now = m.is_pressed(report);
            let before = self.pressed.insert(*id, now).unwrap_or(false);
            if now != before {
                out.push(if now {
                    ControlEvent::ButtonDown(*id)
                } else {
                    ControlEvent::ButtonUp(*id)
                });
            }
        }
        for (id, a) in &self.profile.axes {
            let Some(raw) = a.read_raw(report) else {
                continue;
            };
            let Some(raw) = a.filter(self.raw_axes.get(id).copied(), raw) else {
                continue;
            };
            self.raw_axes.insert(*id, raw);
            let v = match id {
                AxisId::Platter => a.normalize_signed(raw),
                AxisId::Fader | AxisId::Knob => a.normalize_unit(raw),
            };
            out.push(ControlEvent::Axis(*id, v));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Synthetic layout (same spirit as the TS tests, not the real dongle).
    fn profile() -> ControllerProfile {
        let json = r#"{
          "version": 1,
          "device": { "vendorId": 1, "productId": 2 },
          "buttons": {
            "green": { "byte": 0, "mask": 2, "value": 2 },
            "up":    { "byte": 2, "mask": 15, "value": 0 }
          },
          "axes": {
            "platter": { "byte": 6, "width": 8, "littleEndian": true, "bitMask": 255,
                         "encoding": "unsigned", "min": 96, "center": 128, "max": 160 },
            "fader":   { "byte": 19, "width": 16, "littleEndian": true, "bitMask": 1023,
                         "encoding": "unsigned", "min": 0, "center": 512, "max": 1020 }
          },
          "createdAt": "x"
        }"#;
        serde_json::from_str(json).unwrap()
    }

    fn rest() -> Vec<u8> {
        let mut r = vec![0u8; 27];
        r[2] = 0x08;
        r[6] = 128;
        r[19] = 0x00;
        r[20] = 0x02;
        r
    }

    #[test]
    fn json_roundtrip_is_camel_case() {
        let p = profile();
        let s = serde_json::to_string(&p).unwrap();
        assert!(s.contains("\"littleEndian\":true"));
        assert!(s.contains("\"vendorId\":1"));
        assert!(s.contains("\"platter\""));
        let back: ControllerProfile = serde_json::from_str(&s).unwrap();
        assert_eq!(back, p);
        assert!(p.validate().is_ok());
    }

    #[test]
    fn keeps_calibration_untouched() {
        let mut p = profile();
        assert!(!serde_json::to_string(&p).unwrap().contains("calibration"));
        p.calibration = Some(serde_json::json!({ "platterDeadzone": 0.04, "lefty": true }));
        let s = serde_json::to_string(&p).unwrap();
        let back: ControllerProfile = serde_json::from_str(&s).unwrap();
        assert_eq!(back.calibration, p.calibration);
    }

    #[test]
    fn decodes_changes_only() {
        let mut d = Decoder::new(profile());
        let first = d.feed(&rest());
        assert_eq!(
            first,
            vec![
                ControlEvent::Axis(AxisId::Platter, 0.0),
                ControlEvent::Axis(AxisId::Fader, 0.5)
            ]
        );
        assert!(d.feed(&rest()).is_empty());

        let mut r = rest();
        r[0] = 0x02;
        r[2] = 0x00;
        r[6] = 144;
        assert_eq!(
            d.feed(&r),
            vec![
                ControlEvent::ButtonDown(ButtonId::Green),
                ControlEvent::ButtonDown(ButtonId::Up),
                ControlEvent::Axis(AxisId::Platter, 0.5)
            ]
        );
        r[0] = 0;
        assert_eq!(d.feed(&r), vec![ControlEvent::ButtonUp(ButtonId::Green)]);
    }

    #[test]
    fn hat_neutral_is_not_pressed() {
        let p = profile();
        assert!(!p.buttons[&ButtonId::Up].is_pressed(&rest()));
    }

    #[test]
    fn axis_reading() {
        let p = profile();
        let fader = &p.axes[&AxisId::Fader];
        let mut r = rest();
        r[19] = 0xfc;
        r[20] = 0xf3; // high bits outside the mask are ignored
        assert_eq!(fader.read_raw(&r), Some(0x3fc));
        assert_eq!(fader.normalize_unit(1020), 1.0);
        assert_eq!(fader.read_raw(&r[..19]), None);

        let twos = AxisMapping {
            byte: 0,
            width: 8,
            little_endian: true,
            bit_mask: 0xff,
            encoding: AxisEncoding::TwosComplement,
            min: -20,
            center: 0,
            max: 20,
            wraps: false,
            deadband: 0,
        };
        assert_eq!(twos.read_raw(&[0xec]), Some(-20));
        assert_eq!(twos.normalize_signed(-20), -1.0);
        assert_eq!(twos.normalize_signed(40), 1.0);
    }

    #[test]
    fn reversed_axis() {
        let a = AxisMapping {
            byte: 0,
            width: 8,
            little_endian: true,
            bit_mask: 0xff,
            encoding: AxisEncoding::Unsigned,
            min: 200,
            center: 128,
            max: 50,
            wraps: false,
            deadband: 0,
        };
        assert_eq!(a.normalize_signed(50), 1.0);
        assert_eq!(a.normalize_signed(200), -1.0);
    }

    #[test]
    fn deadband_filters_jitter_and_snaps() {
        let mut p = profile();
        p.axes.get_mut(&AxisId::Fader).unwrap().deadband = 10;
        let f = p.axes[&AxisId::Fader].clone();
        assert_eq!(f.filter(None, 505), Some(512));
        assert_eq!(f.filter(Some(512), 518), None);
        assert_eq!(f.filter(Some(512), 530), Some(530));
        assert_eq!(f.filter(Some(530), 536), None);
        assert_eq!(f.filter(Some(700), 1016), Some(1020));

        let mut d = Decoder::new(p);
        let mut r = rest();
        assert_eq!(
            d.feed(&r),
            vec![
                ControlEvent::Axis(AxisId::Platter, 0.0),
                ControlEvent::Axis(AxisId::Fader, 0.5)
            ]
        );
        r[19] = 0x05; // 517: jitter around the centre
        assert!(d.feed(&r).is_empty());
    }

    #[test]
    fn deadband_wraps() {
        let k = AxisMapping {
            byte: 0,
            width: 16,
            little_endian: true,
            bit_mask: 0x3ff,
            encoding: AxisEncoding::Unsigned,
            min: 0,
            center: 512,
            max: 1023,
            wraps: true,
            deadband: 10,
        };
        assert_eq!(k.filter(Some(1020), 3), None);
        assert_eq!(k.filter(Some(1020), 20), Some(20));
    }
}
