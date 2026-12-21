//! `settings.json` in `%APPDATA%/Spinback`. Unknown fields are preserved, so settings
//! added later by other parts of the app survive a save from here.

use crate::paths;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const SETTINGS_FILE: &str = "settings.json";

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// Folders scanned for maps (e.g. `osu!/Songs`). Read-only for the app.
    #[serde(default)]
    pub map_folders: Vec<String>,
    /// Ids of the mods switched on (see `mods.rs`).
    #[serde(default)]
    pub enabled_mods: Vec<String>,
    #[serde(flatten)]
    pub other: serde_json::Map<String, serde_json::Value>,
}

impl Settings {
    pub fn map_folder_paths(&self) -> Vec<PathBuf> {
        self.map_folders.iter().map(PathBuf::from).collect()
    }
}

/// Reads the settings; a file that cannot be parsed is kept aside as
/// `settings.broken.json` (so the next save does not silently lose it) and defaults apply.
pub fn load(dir: &Path) -> Settings {
    let path = dir.join(SETTINGS_FILE);
    let Ok(text) = std::fs::read_to_string(&path) else {
        return Settings::default();
    };
    match serde_json::from_str(&text) {
        Ok(s) => s,
        Err(e) => {
            eprintln!(
                "[spinback] settings.json cannot be read ({e}): kept as settings.broken.json"
            );
            let _ = std::fs::rename(&path, dir.join("settings.broken.json"));
            Settings::default()
        }
    }
}

pub fn save(dir: &Path, s: &Settings) -> Result<(), String> {
    let json = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    paths::write_atomic(&dir.join(SETTINGS_FILE), json.as_bytes())
}

/// Normalises a folder list: trimmed, existing directories only, no duplicates.
pub fn clean_folders(folders: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for f in folders {
        let f = f.trim().trim_end_matches(['\\', '/']).to_string();
        if f.is_empty() || !Path::new(&f).is_dir() {
            continue;
        }
        if !out.iter().any(|o| o.eq_ignore_ascii_case(&f)) {
            out.push(f);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_unknown_fields_and_cleans_folders() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join(SETTINGS_FILE),
            r#"{"mapFolders":["x"],"audioOffsetMs":12}"#,
        )
        .unwrap();
        let mut s = load(tmp.path());
        assert_eq!(s.map_folders, vec!["x"]);
        let dir = tmp.path().to_string_lossy().into_owned();
        s.map_folders = clean_folders(&[
            dir.clone(),
            format!("{dir}\\"),
            "Z:/does/not/exist".into(),
            " ".into(),
        ]);
        assert_eq!(s.map_folders, vec![dir]);
        save(tmp.path(), &s).unwrap();
        let text = std::fs::read_to_string(tmp.path().join(SETTINGS_FILE)).unwrap();
        assert!(text.contains("audioOffsetMs"));
        assert!(load(Path::new("Z:/nope")).map_folders.is_empty());
    }

    #[test]
    fn broken_file_is_kept_aside() {
        let dir = std::env::temp_dir().join(format!("spinback-settings-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(SETTINGS_FILE), "{ not json").unwrap();
        let s = load(&dir);
        assert!(s.map_folders.is_empty());
        assert!(dir.join("settings.broken.json").is_file());
        assert!(!dir.join(SETTINGS_FILE).exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
