//! Edited charts: `%APPDATA%/Spinback/charts/<songId>/<diffId>.<profile>.spinback.json`.
//! One file per difficulty and profile, written by the editor (M7).

use crate::paths;
use crate::text::msg;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

const PROFILES: &[&str] = &["easy", "medium", "hard", "expert"];
const SUFFIX: &str = ".spinback.json";

/// Ids are hashes or numbers: no path tricks possible.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn chart_file(root: &Path, song_id: &str, diff_id: &str, profile: &str) -> Result<PathBuf, String> {
    if !valid_id(song_id) || !valid_id(diff_id) || !PROFILES.contains(&profile) {
        return Err(msg(
            "invalidChart",
            &[&format!("{song_id}/{diff_id}.{profile}")],
        ));
    }
    Ok(root
        .join(song_id)
        .join(format!("{diff_id}.{profile}{SUFFIX}")))
}

pub fn charts_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(paths::spinback_dir(app)?.join("charts"))
}

/// A saved chart, from its file name.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedChart {
    pub song_id: String,
    pub diff_id: String,
    pub profile: String,
}

fn saved_charts(root: &Path) -> Vec<SavedChart> {
    let mut out: Vec<SavedChart> = walkdir::WalkDir::new(root)
        .min_depth(2)
        .max_depth(2)
        .into_iter()
        .filter_map(Result::ok)
        .filter_map(|e| {
            let song_id = e.path().parent()?.file_name()?.to_str()?.to_string();
            let name = e.file_name().to_str()?.strip_suffix(SUFFIX)?;
            let (diff_id, profile) = name.rsplit_once('.')?;
            PROFILES.contains(&profile).then(|| SavedChart {
                song_id,
                diff_id: diff_id.to_string(),
                profile: profile.to_string(),
            })
        })
        .collect();
    out.sort_by(|a, b| (&a.diff_id, &a.profile).cmp(&(&b.diff_id, &b.profile)));
    out
}

/// Every chart saved by the editor (which maps are edited; charts of the created maps).
#[tauri::command]
pub async fn chart_list(app: AppHandle) -> Result<Vec<SavedChart>, String> {
    Ok(saved_charts(&charts_root(&app)?))
}

/// Profiles with a saved chart for one difficulty.
fn saved_profiles(root: &Path, song_id: &str, diff_id: &str) -> Vec<String> {
    PROFILES
        .iter()
        .filter(|p| {
            chart_file(root, song_id, diff_id, p)
                .map(|f| f.is_file())
                .unwrap_or(false)
        })
        .map(|p| p.to_string())
        .collect()
}

#[tauri::command]
pub fn chart_read(
    app: AppHandle,
    song_id: String,
    diff_id: String,
    profile: String,
) -> Result<Option<String>, String> {
    let path = chart_file(&charts_root(&app)?, &song_id, &diff_id, &profile)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(msg("cannotRead", &[&path.display(), &e])),
    }
}

#[tauri::command]
pub fn chart_write(
    app: AppHandle,
    song_id: String,
    diff_id: String,
    profile: String,
    contents: String,
) -> Result<String, String> {
    serde_json::from_str::<serde_json::Value>(&contents).map_err(|e| msg("invalidChart", &[&e]))?;
    let path = chart_file(&charts_root(&app)?, &song_id, &diff_id, &profile)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| msg("cannotCreate", &[&dir.display(), &e]))?;
    }
    paths::write_atomic(&path, contents.as_bytes())?;
    Ok(path.display().to_string())
}

#[tauri::command]
pub fn chart_delete(
    app: AppHandle,
    song_id: String,
    diff_id: String,
    profile: String,
) -> Result<(), String> {
    let path = chart_file(&charts_root(&app)?, &song_id, &diff_id, &profile)?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(msg("cannotDelete", &[&path.display(), &e])),
    }
}

#[tauri::command]
pub fn chart_profiles(
    app: AppHandle,
    song_id: String,
    diff_id: String,
) -> Result<Vec<String>, String> {
    if !valid_id(&song_id) || !valid_id(&diff_id) {
        return Err(msg("invalidChart", &[&format!("{song_id}/{diff_id}")]));
    }
    Ok(saved_profiles(&charts_root(&app)?, &song_id, &diff_id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chart_paths_cannot_escape() {
        let root = Path::new("root");
        let f = chart_file(root, "22", "abc123", "hard").unwrap();
        assert_eq!(f, root.join("22").join("abc123.hard.spinback.json"));
        assert!(chart_file(root, "../x", "abc", "hard").is_err());
        assert!(chart_file(root, "22", "a/b", "hard").is_err());
        assert!(chart_file(root, "22", "abc", "insane").is_err());
        assert!(chart_file(root, "", "abc", "easy").is_err());
    }

    #[test]
    fn lists_saved_profiles() {
        let root = std::env::temp_dir().join(format!("spinback-charts-{}", std::process::id()));
        let dir = root.join("7");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("d1.hard.spinback.json"), "{}").unwrap();
        std::fs::write(dir.join("d1.easy.spinback.json"), "{}").unwrap();
        std::fs::write(dir.join("d2.expert.spinback.json"), "{}").unwrap();
        assert_eq!(saved_profiles(&root, "7", "d1"), vec!["easy", "hard"]);
        assert!(saved_profiles(&root, "8", "d1").is_empty());
        std::fs::write(dir.join("notes.txt"), "").unwrap();
        let all: Vec<String> = saved_charts(&root)
            .iter()
            .map(|c| format!("{}/{}.{}", c.song_id, c.diff_id, c.profile))
            .collect();
        assert_eq!(all, ["7/d1.easy", "7/d1.hard", "7/d2.expert"]);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
