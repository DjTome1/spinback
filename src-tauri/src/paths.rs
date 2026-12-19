//! Application data folder: `%APPDATA%/Spinback`.

use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};

pub const CONTROLLER_PROFILE_FILE: &str = "controller-profile.json";

pub fn spinback_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .data_dir()
        .map_err(|e| format!("cannot resolve %APPDATA%: {e}"))?
        .join("Spinback");
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    Ok(dir)
}

/// Writes `contents` atomically (temp file + rename).
pub fn write_atomic(path: &std::path::Path, contents: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, contents).map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("cannot write {}: {e}", path.display()))
}
