//! Maps made in Spinback: `%APPDATA%/Spinback/maps/<id>/` with a copy of the chosen audio (and
//! of the cover and the video, if any) and `map.osu`, which holds title, artist and timing.
//! The library scans this folder like the others; the notes are in the charts of the editor.
//! The files the user picks are only read, never moved or changed.

use crate::library::{created_song_id, is_created_id, md5_hex};
use crate::paths;
use crate::text::msg;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

pub const FOLDER: &str = "maps";
const MAP_FILE: &str = "map.osu";
const MB: u64 = 1024 * 1024;

/// What can be added to a map: name of the copy, accepted formats, largest size.
struct Kind {
    name: &'static str,
    extensions: &'static [&'static str],
    max_bytes: u64,
}

const KINDS: &[Kind] = &[
    Kind {
        name: "audio",
        extensions: &["mp3", "ogg", "wav", "flac", "m4a", "aac", "opus"],
        // Same limit as `library::read_map_file`: the previews read it whole.
        max_bytes: 64 * MB,
    },
    Kind {
        name: "cover",
        extensions: &["jpg", "jpeg", "png", "webp"],
        max_bytes: 20 * MB,
    },
    Kind {
        name: "video",
        extensions: &["mp4", "m4v", "webm", "mov"],
        max_bytes: 1024 * MB,
    },
];

fn maps_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(paths::spinback_dir(app)?.join(FOLDER))
}

fn map_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    if is_created_id(id) {
        Ok(root.join(id))
    } else {
        Err(msg("mapNotFound", &[&id]))
    }
}

fn existing_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    let dir = map_dir(root, id)?;
    if dir.is_dir() {
        Ok(dir)
    } else {
        Err(msg("mapNotFound", &[&id]))
    }
}

fn new_id(source: &str) -> String {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let n = COUNT.fetch_add(1, Ordering::Relaxed);
    md5_hex(format!("{now}:{n}:{}:{source}", std::process::id()).as_bytes())
}

fn kind_of(name: &str) -> Result<&'static Kind, String> {
    KINDS
        .iter()
        .find(|k| k.name == name)
        .ok_or_else(|| msg("invalidFileName", &[&name]))
}

fn remove_kind(dir: &Path, kind: &Kind, keep: Option<&str>) {
    for ext in kind.extensions {
        let name = format!("{}.{ext}", kind.name);
        if keep != Some(name.as_str()) {
            let _ = std::fs::remove_file(dir.join(name));
        }
    }
}

/// Copies `source` into the map as `<kind>.<ext>`, replacing the previous one.
fn add_file(dir: &Path, source: &Path, kind: &Kind) -> Result<String, String> {
    let ext = source
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .filter(|e| kind.extensions.contains(&e.as_str()))
        .ok_or_else(|| msg("formatNotSupported", &[&source.display()]))?;
    let meta =
        std::fs::metadata(source).map_err(|e| msg("cannotRead", &[&source.display(), &e]))?;
    if !meta.is_file() {
        return Err(msg("invalidPath", &[]));
    }
    if meta.len() > kind.max_bytes {
        return Err(msg("fileTooBig", &[&source.display()]));
    }
    let name = format!("{}.{ext}", kind.name);
    let target = dir.join(&name);
    // Copy aside first: a failed copy must not cost the previous file.
    let tmp = dir.join(format!("{}.tmp", kind.name));
    std::fs::copy(source, &tmp).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        msg("cannotWrite", &[&target.display(), &e])
    })?;
    std::fs::rename(&tmp, &target).map_err(|e| msg("cannotWrite", &[&target.display(), &e]))?;
    remove_kind(dir, kind, Some(&name));
    Ok(name)
}

/// Folders left without `map.osu` by a creation that was never finished (app closed midway).
fn clean_unfinished(root: &Path) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for e in entries.filter_map(Result::ok) {
        let path = e.path();
        if is_created_id(&e.file_name().to_string_lossy())
            && path.is_dir()
            && !path.join(MAP_FILE).exists()
        {
            let _ = std::fs::remove_dir_all(path);
        }
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewMap {
    pub id: String,
    pub song_id: String,
    pub folder: String,
    /// Name of the copied audio inside `folder`.
    pub audio_file: String,
}

fn begin(root: &Path, audio: &str) -> Result<NewMap, String> {
    clean_unfinished(root);
    let id = new_id(audio);
    let dir = map_dir(root, &id)?;
    std::fs::create_dir_all(&dir).map_err(|e| msg("cannotCreate", &[&dir.display(), &e]))?;
    let copied = kind_of("audio").and_then(|k| add_file(&dir, Path::new(audio), k));
    match copied {
        Ok(audio_file) => Ok(NewMap {
            song_id: created_song_id(&id),
            id,
            folder: dir.display().to_string(),
            audio_file,
        }),
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            Err(e)
        }
    }
}

fn save(root: &Path, id: &str, contents: &str) -> Result<(), String> {
    let dir = existing_dir(root, id)?;
    let own = contents
        .lines()
        .any(|l| l.strip_prefix("SpinbackId:").map(str::trim) == Some(id));
    if !contents.starts_with("osu file format v") || !own {
        return Err(msg("notOsu", &[]));
    }
    paths::write_atomic(&dir.join(MAP_FILE), contents.as_bytes())
}

fn delete(root: &Path, charts: &Path, id: &str) -> Result<(), String> {
    let dir = map_dir(root, id)?;
    for d in [dir, charts.join(created_song_id(id))] {
        match std::fs::remove_dir_all(&d) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(msg("cannotDelete", &[&d.display(), &e])),
        }
    }
    Ok(())
}

/// Starts a new map from an audio file picked by the user (copied into the app's folder).
/// It becomes part of the library with the first `created_save`.
#[tauri::command]
pub async fn created_begin(app: AppHandle, audio: String) -> Result<NewMap, String> {
    begin(&maps_root(&app)?, &audio)
}

/// Adds or replaces the cover or the video; returns the name of the copy.
#[tauri::command]
pub async fn created_add_file(
    app: AppHandle,
    id: String,
    kind: String,
    path: String,
) -> Result<String, String> {
    let dir = existing_dir(&maps_root(&app)?, &id)?;
    add_file(&dir, Path::new(&path), kind_of(&kind)?)
}

/// Removes the cover or the video (a map always keeps its audio).
#[tauri::command]
pub fn created_remove_file(app: AppHandle, id: String, kind: String) -> Result<(), String> {
    let dir = existing_dir(&maps_root(&app)?, &id)?;
    if kind == "audio" {
        return Err(msg("invalidFileName", &[&kind]));
    }
    remove_kind(&dir, kind_of(&kind)?, None);
    Ok(())
}

/// Writes `map.osu` (title, artist, timing…).
#[tauri::command]
pub fn created_save(app: AppHandle, id: String, contents: String) -> Result<(), String> {
    save(&maps_root(&app)?, &id, &contents)
}

/// Deletes a created map with its charts.
#[tauri::command]
pub fn created_delete(app: AppHandle, id: String) -> Result<(), String> {
    delete(&maps_root(&app)?, &crate::charts::charts_root(&app)?, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library;

    fn osu(id: &str, title: &str) -> String {
        format!("osu file format v14\n\n[General]\nAudioFilename: audio.mp3\nMode: 3\n\n[Metadata]\nTitle:{title}\nArtist:Me\nBeatmapSetID:-1\nSpinbackId:{id}\n\n[Difficulty]\nCircleSize:3\n\n[TimingPoints]\n100,500,4,1,0,100,1,0\n\n[HitObjects]\n")
    }

    #[test]
    fn life_of_a_created_map() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("maps");
        let charts = tmp.path().join("charts");
        let song = tmp.path().join("My Song.MP3");
        std::fs::write(&song, "sound").unwrap();

        // A creation left midway disappears with the next one.
        let lost = begin(&root, &song.to_string_lossy()).unwrap();
        let map = begin(&root, &song.to_string_lossy()).unwrap();
        assert!(!root.join(&lost.id).exists());
        assert_eq!(map.audio_file, "audio.mp3");
        assert!(song.is_file(), "the original stays where it is");

        // Title and timing can change: the id does not.
        save(&root, &map.id, &osu(&map.id, "First")).unwrap();
        let scan = || library::scan(std::slice::from_ref(&root), &Default::default(), &|_, _| {}).1;
        let a = scan().entries.remove(0);
        save(&root, &map.id, &osu(&map.id, "Second")).unwrap();
        let b = scan().entries.remove(0);
        assert_eq!((a.title.as_str(), b.title.as_str()), ("First", "Second"));
        assert_eq!((&a.id, &a.song_id), (&b.id, &b.song_id));
        assert_eq!((&b.id, &b.song_id), (&map.id, &map.song_id));
        assert!(b.created);

        // A cover replaces the previous one, whatever its format.
        let dir = root.join(&map.id);
        for ext in ["png", "jpg"] {
            let img = tmp.path().join(format!("pic.{ext}"));
            std::fs::write(&img, ext).unwrap();
            let name = add_file(&dir, &img, kind_of("cover").unwrap()).unwrap();
            assert_eq!(name, format!("cover.{ext}"));
        }
        assert!(!dir.join("cover.png").exists());
        assert!(add_file(&dir, &song, kind_of("cover").unwrap()).is_err());
        assert!(dir.join("cover.jpg").is_file());

        std::fs::create_dir_all(charts.join(&map.song_id)).unwrap();
        delete(&root, &charts, &map.id).unwrap();
        assert!(!dir.exists() && !charts.join(&map.song_id).exists());
        assert!(song.is_file());
    }

    #[test]
    fn refuses_paths_and_foreign_files() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("maps");
        for id in ["", "..", "../x", "ABCDEF00112233445566778899aabbcc"] {
            assert!(save(&root, id, "osu file format v14").is_err());
            assert!(delete(&root, tmp.path(), id).is_err());
        }
        let text = tmp.path().join("notes.txt");
        std::fs::write(&text, "x").unwrap();
        assert!(begin(&root, &text.to_string_lossy()).is_err());
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
        let song = tmp.path().join("a.ogg");
        std::fs::write(&song, "x").unwrap();
        let map = begin(&root, &song.to_string_lossy()).unwrap();
        let other = "0".repeat(32);
        assert!(save(&root, &map.id, &osu(&other, "Not mine")).is_err());
    }
}
