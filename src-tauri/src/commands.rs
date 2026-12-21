//! Tauri commands exposed to the frontend.

use crate::clock;
use crate::hid::profile::ControllerProfile;
use crate::hid::reader::{self, HidMessage, ReaderConfig};
use crate::hid::{HidDeviceDto, HidState};
use crate::paths::{self, CONTROLLER_PROFILE_FILE};
use crate::text::msg;
use serde::Serialize;
use std::ffi::CString;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub fn now_us() -> u64 {
    clock::now_us()
}

#[tauri::command]
pub fn app_data_dir(app: AppHandle) -> Result<String, String> {
    Ok(paths::spinback_dir(&app)?.display().to_string())
}

#[tauri::command]
pub fn hid_list_devices(state: State<'_, HidState>) -> Result<Vec<HidDeviceDto>, String> {
    state.with_api(|api| {
        api.refresh_devices()
            .map_err(|e| msg("hidEnumeration", &[&e]))?;
        let mut list: Vec<HidDeviceDto> = api.device_list().map(HidDeviceDto::from).collect();
        list.sort_by(|a, b| {
            (a.vendor_id, a.product_id, &a.path).cmp(&(b.vendor_id, b.product_id, &b.path))
        });
        list.dedup_by(|a, b| a.path == b.path);
        Ok(list)
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedDevice {
    pub vendor_id: u16,
    pub product_id: u16,
    pub decoding: bool,
}

/// Opens a device by path and starts the reader thread (closing any previous one of the slot).
#[tauri::command]
pub fn hid_open(
    state: State<'_, HidState>,
    slot: usize,
    path: String,
    raw: bool,
    on_message: Channel<HidMessage>,
) -> Result<OpenedDevice, String> {
    let reader = state
        .readers
        .get(slot)
        .ok_or_else(|| msg("deviceNotFound", &[]))?;
    state.stop_reader(slot);
    let cpath = CString::new(path.clone()).map_err(|_| msg("invalidPath", &[]))?;
    let (device, vendor_id, product_id) = state.with_api(|api| {
        let info = api
            .device_list()
            .find(|d| d.path().to_string_lossy() == path)
            .map(|d| (d.vendor_id(), d.product_id()))
            .ok_or_else(|| msg("deviceNotFound", &[]))?;
        let dev = api
            .open_path(&cpath)
            .map_err(|e| msg("cannotOpenDevice", &[&e]))?;
        Ok((dev, info.0, info.1))
    })?;
    let decoding = state
        .profile
        .get()
        .is_some_and(|p| p.device.vendor_id == vendor_id && p.device.product_id == product_id);
    let cfg = ReaderConfig {
        vendor_id,
        product_id,
        send_raw: raw,
    };
    let handle = reader::spawn(device, cfg, state.profile.clone(), on_message);
    *reader.lock().map_err(|_| "HID state poisoned")? = Some(handle);
    Ok(OpenedDevice {
        vendor_id,
        product_id,
        decoding,
    })
}

#[tauri::command]
pub fn hid_close(state: State<'_, HidState>, slot: usize) {
    state.stop_reader(slot);
}

fn read_profile(app: &AppHandle) -> Result<Option<ControllerProfile>, String> {
    let path = paths::spinback_dir(app)?.join(CONTROLLER_PROFILE_FILE);
    if !path.exists() {
        return Ok(None);
    }
    let text =
        std::fs::read_to_string(&path).map_err(|e| msg("cannotRead", &[&path.display(), &e]))?;
    let profile: ControllerProfile =
        serde_json::from_str(&text).map_err(|e| msg("invalidFile", &[&path.display(), &e]))?;
    profile.validate()?;
    Ok(Some(profile))
}

/// Loads `controller-profile.json` (None if missing) and makes it the active profile.
#[tauri::command]
pub fn profile_load(
    app: AppHandle,
    state: State<'_, HidState>,
) -> Result<Option<ControllerProfile>, String> {
    let profile = read_profile(&app)?;
    state.profile.set(profile.clone());
    Ok(profile)
}

/// Saves the profile and activates it immediately (the reader rebuilds its decoder).
#[tauri::command]
pub fn profile_save(
    app: AppHandle,
    state: State<'_, HidState>,
    profile: ControllerProfile,
) -> Result<String, String> {
    profile.validate()?;
    let path = paths::spinback_dir(&app)?.join(CONTROLLER_PROFILE_FILE);
    let json = serde_json::to_string_pretty(&profile).map_err(|e| e.to_string())?;
    paths::write_atomic(&path, json.as_bytes())?;
    state.profile.set(Some(profile));
    Ok(path.display().to_string())
}

/// Loads the saved profile at startup; a broken file is reported, not fatal.
pub fn load_profile_at_startup(app: &AppHandle, state: &HidState) {
    match read_profile(app) {
        Ok(p) => state.profile.set(p),
        Err(e) => eprintln!("[spinback] {e}"),
    }
}

/// Saves a diagnostic HID capture (JSON produced by the frontend) in
/// `%APPDATA%/Spinback/hid-captures/<file_name>`; returns the full path.
#[tauri::command]
pub fn capture_save(app: AppHandle, file_name: String, contents: String) -> Result<String, String> {
    let valid = !file_name.is_empty()
        && file_name.ends_with(".json")
        && file_name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !file_name.contains("..");
    if !valid {
        return Err(msg("invalidFileName", &[&file_name]));
    }
    serde_json::from_str::<serde_json::Value>(&contents).map_err(|e| msg("invalidLog", &[&e]))?;
    let dir = paths::spinback_dir(&app)?.join("hid-captures");
    std::fs::create_dir_all(&dir).map_err(|e| msg("cannotCreate", &[&dir.display(), &e]))?;
    let path = dir.join(file_name);
    paths::write_atomic(&path, contents.as_bytes())?;
    Ok(path.display().to_string())
}

// ------------------------------------------------------------------ cache & samples

/// Kinds of cached data under `%APPDATA%/Spinback/cache/<kind>/<key>.json`.
const CACHE_KINDS: &[&str] = &["analysis", "mapstats"];
const SAMPLE_EXTENSIONS: &[&str] = &["wav", "ogg", "mp3", "flac"];

/// Cache keys are hashes (plus a version suffix): no path tricks possible.
fn valid_cache_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 80
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn cache_path(app: &AppHandle, kind: &str, key: &str) -> Result<std::path::PathBuf, String> {
    if !CACHE_KINDS.contains(&kind) || !valid_cache_key(key) {
        return Err(msg("invalidCacheEntry", &[&kind, &key]));
    }
    let dir = paths::spinback_dir(app)?.join("cache").join(kind);
    std::fs::create_dir_all(&dir).map_err(|e| msg("cannotCreate", &[&dir.display(), &e]))?;
    Ok(dir.join(format!("{key}.json")))
}

/// Reads a cached JSON document, `None` if absent.
#[tauri::command]
pub fn cache_read(app: AppHandle, kind: String, key: String) -> Result<Option<String>, String> {
    let path = cache_path(&app, &kind, &key)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(msg("cannotRead", &[&path.display(), &e])),
    }
}

#[tauri::command]
pub fn cache_write(
    app: AppHandle,
    kind: String,
    key: String,
    contents: String,
) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&contents)
        .map_err(|e| msg("invalidCacheData", &[&e]))?;
    paths::write_atomic(&cache_path(&app, &kind, &key)?, contents.as_bytes())
}

/// The user's scratch samples: audio files in `%APPDATA%/Spinback/samples` (created if missing).
#[tauri::command]
pub fn samples_list(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = paths::spinback_dir(&app)?.join("samples");
    std::fs::create_dir_all(&dir).map_err(|e| msg("cannotCreate", &[&dir.display(), &e]))?;
    let mut out: Vec<String> = std::fs::read_dir(&dir)
        .map_err(|e| msg("cannotRead", &[&dir.display(), &e]))?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .and_then(|x| x.to_str())
                    .is_some_and(|x| SAMPLE_EXTENSIONS.contains(&x.to_ascii_lowercase().as_str()))
        })
        .map(|p| p.display().to_string())
        .collect();
    out.sort();
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::valid_cache_key;

    #[test]
    fn cache_keys_cannot_escape() {
        assert!(valid_cache_key("0123abcdef-v1"));
        assert!(!valid_cache_key(""));
        assert!(!valid_cache_key("../x"));
        assert!(!valid_cache_key("a/b"));
        assert!(!valid_cache_key("a\\b"));
        assert!(!valid_cache_key("a.json"));
    }
}

// ------------------------------------------------------------------ settings & library

use crate::created;
use crate::library::{self, BeatmapEntry, LibraryIndex, LibraryView, ResolvedMap};
use crate::mirror;
use crate::settings::{self, Settings};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

#[tauri::command]
pub fn settings_load(app: AppHandle) -> Result<Settings, String> {
    Ok(settings::load(&paths::spinback_dir(&app)?))
}

/// Saves the map folders (only existing directories are kept) and returns the settings.
#[tauri::command]
pub fn settings_set_map_folders(app: AppHandle, folders: Vec<String>) -> Result<Settings, String> {
    let dir = paths::spinback_dir(&app)?;
    let mut s = settings::load(&dir);
    s.map_folders = settings::clean_folders(&folders);
    settings::save(&dir, &s)?;
    allow_asset_dirs(&app, &s);
    Ok(s)
}

/// Sets one top-level settings field (game options etc.); `mapFolders` has its own command.
#[tauri::command]
pub fn settings_set_value(
    app: AppHandle,
    key: String,
    value: serde_json::Value,
) -> Result<Settings, String> {
    if key.is_empty() || key == "mapFolders" {
        return Err(msg("keyNotEditable", &[&format!("{key:?}")]));
    }
    let dir = paths::spinback_dir(&app)?;
    let mut s = settings::load(&dir);
    s.other.insert(key, value);
    settings::save(&dir, &s)?;
    Ok(s)
}

/// Lets the webview read (asset protocol, read-only) the map folders and the app data
/// folder, where extracted `.osz` live: nothing else (spec §13).
pub fn allow_asset_dirs(app: &AppHandle, s: &Settings) {
    let scope = app.asset_protocol_scope();
    let mut dirs = s.map_folder_paths();
    if let Ok(dir) = paths::spinback_dir(app) {
        dirs.push(dir);
    }
    for d in dirs {
        if let Err(e) = scope.allow_directory(&d, true) {
            eprintln!("asset scope {}: {e}", d.display());
        }
    }
}

pub fn allow_asset_dirs_at_startup(app: &AppHandle) {
    if let Ok(dir) = paths::spinback_dir(app) {
        allow_asset_dirs(app, &settings::load(&dir));
    }
}

#[derive(Default)]
pub struct LibraryState {
    index: Mutex<Option<LibraryIndex>>,
    scanning: AtomicBool,
}

fn with_index<T>(
    app: &AppHandle,
    state: &LibraryState,
    f: impl FnOnce(&LibraryIndex) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state.index.lock().map_err(|_| "library state poisoned")?;
    if guard.is_none() {
        let path = paths::spinback_dir(app)?.join(library::INDEX_FILE);
        *guard = Some(library::load_index(&path));
    }
    match guard.as_ref() {
        Some(index) => f(index),
        None => Err(msg("noIndex", &[])),
    }
}

/// The cached library (no scan): instant at startup.
#[tauri::command]
pub fn library_load(app: AppHandle, state: State<'_, LibraryState>) -> Result<LibraryView, String> {
    with_index(&app, &state, |index| Ok(library::snapshot_of(index).into()))
}

/// Full details of one difficulty.
#[tauri::command]
pub fn library_entry(
    app: AppHandle,
    state: State<'_, LibraryState>,
    id: String,
) -> Result<BeatmapEntry, String> {
    with_index(&app, &state, |index| {
        library::find_entry(index, &id)
            .cloned()
            .ok_or_else(|| msg("mapNotFound", &[&id]))
    })
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub done: usize,
    pub total: usize,
}

/// Progress is reported every this many files.
const SCAN_PROGRESS_EVERY: usize = 250;

/// Scans the configured map folders (incrementally) and saves `library-index.json`.
#[tauri::command]
pub async fn library_scan(
    app: AppHandle,
    state: State<'_, LibraryState>,
    on_progress: Channel<ScanProgress>,
) -> Result<LibraryView, String> {
    if state.scanning.swap(true, Ordering::SeqCst) {
        return Err(msg("scanRunning", &[]));
    }
    let result = async {
        let dir = paths::spinback_dir(&app)?;
        let mut roots = settings::load(&dir).map_folder_paths();
        // The maps made here and the downloaded ones.
        for own in [created::FOLDER, mirror::FOLDER].map(|f| dir.join(f)) {
            if own.is_dir() {
                roots.push(own);
            }
        }
        with_index(&app, &state, |_| Ok(()))?; // make sure the cached index is loaded
        let previous = state
            .index
            .lock()
            .map_err(|_| "library state poisoned".to_string())?
            .take()
            .unwrap_or_default();
        let (index, snapshot) = tauri::async_runtime::spawn_blocking(move || {
            let cb = |done: usize, total: usize| {
                if done % SCAN_PROGRESS_EVERY == 0 || done == total {
                    let _ = on_progress.send(ScanProgress { done, total });
                }
            };
            library::scan(&roots, &previous, &cb)
        })
        .await
        .map_err(|e| msg("scanStopped", &[&e]))?;
        let json = serde_json::to_vec(&index).map_err(|e| e.to_string())?;
        paths::write_atomic(&dir.join(library::INDEX_FILE), &json)?;
        *state.index.lock().map_err(|_| "library state poisoned")? = Some(index);
        Ok::<_, String>(LibraryView::from(snapshot))
    }
    .await;
    state.scanning.store(false, Ordering::SeqCst);
    result
}

/// Text of a difficulty (from its folder or directly from inside its archive).
#[tauri::command]
pub fn library_read_osu(
    app: AppHandle,
    state: State<'_, LibraryState>,
    id: String,
) -> Result<String, String> {
    let entry = with_index(&app, &state, |index| {
        library::find_entry(index, &id)
            .cloned()
            .ok_or_else(|| msg("mapNotFound", &[&id]))
    })?;
    library::read_osu_text(&entry)
}

/// Folder with the playable files of a difficulty; extracts its `.osz` on demand.
#[tauri::command]
pub async fn library_resolve(
    app: AppHandle,
    state: State<'_, LibraryState>,
    id: String,
) -> Result<ResolvedMap, String> {
    let entry = with_index(&app, &state, |index| {
        library::find_entry(index, &id)
            .cloned()
            .ok_or_else(|| msg("mapNotFound", &[&id]))
    })?;
    let imported = paths::spinback_dir(&app)?.join("imported");
    tauri::async_runtime::spawn_blocking(move || library::resolve_map(&entry, &imported))
        .await
        .map_err(|e| e.to_string())?
}

/// Texts of many difficulties at once (map statistics pass): `None` for unreadable ones.
#[tauri::command]
pub async fn library_read_osu_batch(
    app: AppHandle,
    state: State<'_, LibraryState>,
    ids: Vec<String>,
) -> Result<Vec<Option<String>>, String> {
    let entries: Vec<Option<BeatmapEntry>> = with_index(&app, &state, |index| {
        Ok(ids
            .iter()
            .map(|id| library::find_entry(index, id).cloned())
            .collect())
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        use rayon::prelude::*;
        entries
            .par_iter()
            .map(|e| e.as_ref().and_then(|e| library::read_osu_text(e).ok()))
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// A file next to a difficulty (audio, background), as raw bytes, without extracting archives.
#[tauri::command]
pub async fn library_read_file(
    app: AppHandle,
    state: State<'_, LibraryState>,
    id: String,
    name: String,
) -> Result<tauri::ipc::Response, String> {
    let entry = with_index(&app, &state, |index| {
        library::find_entry(index, &id)
            .cloned()
            .ok_or_else(|| msg("mapNotFound", &[&id]))
    })?;
    let bytes = tauri::async_runtime::spawn_blocking(move || library::read_map_file(&entry, &name))
        .await
        .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

// ------------------------------------------------------------------ player data

/// Player data (records, progress, setlists) in `%APPDATA%/Spinback/player/<name>.json`.
const STORE_NAMES: &[&str] = &["records", "progress", "profile", "setlists"];

fn store_path(app: &AppHandle, name: &str) -> Result<std::path::PathBuf, String> {
    if !STORE_NAMES.contains(&name) {
        return Err(msg("invalidPlayerData", &[&name]));
    }
    let dir = paths::spinback_dir(app)?.join("player");
    std::fs::create_dir_all(&dir).map_err(|e| msg("cannotCreate", &[&dir.display(), &e]))?;
    Ok(dir.join(format!("{name}.json")))
}

#[tauri::command]
pub fn store_read(app: AppHandle, name: String) -> Result<Option<String>, String> {
    let path = store_path(&app, &name)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(msg("cannotRead", &[&path.display(), &e])),
    }
}

/// Writes player data atomically; an older copy is kept as `<name>.bak.json`.
#[tauri::command]
pub fn store_write(app: AppHandle, name: String, contents: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&contents)
        .map_err(|e| msg("invalidPlayerData", &[&e]))?;
    let path = store_path(&app, &name)?;
    if path.is_file() {
        let _ = std::fs::copy(&path, path.with_extension("bak.json"));
    }
    paths::write_atomic(&path, contents.as_bytes())
}
