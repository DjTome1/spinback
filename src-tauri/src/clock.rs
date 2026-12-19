//! Monotonic high-resolution clock shared by the HID thread and the `now_us` command.
//! The frontend estimates the offset between this clock and `performance.now()`.

use std::sync::OnceLock;
use std::time::Instant;

static EPOCH: OnceLock<Instant> = OnceLock::new();

/// Fixes the epoch. Call once at startup (later calls are no-ops).
pub fn init() {
    EPOCH.get_or_init(Instant::now);
}

/// Microseconds since the epoch.
pub fn now_us() -> u64 {
    EPOCH.get_or_init(Instant::now).elapsed().as_micros() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monotonic() {
        init();
        let a = now_us();
        let b = now_us();
        assert!(b >= a);
    }
}
