//! Mods. A mod is a folder in `%APPDATA%/Spinback/mods/<folder>/` with a `mod.json`:
//!
//! ```json
//! { "id": "night-theme", "name": "Notte", "version": "1.0", "author": "...",
//!   "description": "...", "styles": "css/theme.css",
//!   "decks":  [{ "id": "deck", "name": "Giradischi", "file": "deck.glb",
//!                "platter": [-0.18, 0.36, 0] }],
//!   "venues": [{ "id": "stage", "name": "Palco", "file": "stage.glb",
//!                "screen": { "y": 2.4, "z": -4, "fill": [6, 3.4] } }] }
//! ```
//!
//! `id` is the name the mod is switched on and off by (lowercase letters, digits, `-`).
//! `styles` (optional) is a CSS file inside the folder, added to the interface when the mod
//! is on. `decks` and `venues` (optional) are 3D models (`.glb`) that appear as extra choices
//! for the turntable and the venue. The on/off state is kept in `settings.json`
//! (`enabledMods`). With the flag `--safe-mode` no mod is applied, so a bad one can be switched
//! off from the screen.

use crate::paths;
use crate::settings;
use crate::text::msg;
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use tauri::AppHandle;

pub const MODS_DIR: &str = "mods";
pub const MANIFEST_FILE: &str = "mod.json";
pub const SAFE_MODE_FLAG: &str = "--safe-mode";
/// A stylesheet above this size is refused: a mod is text, not a texture pack.
pub const MAX_STYLE_BYTES: u64 = 512 * 1024;
/// A 3D model above this size is refused (the scene must stay light enough to play).
pub const MAX_MODEL_BYTES: u64 = 30 * 1024 * 1024;
/// A PMX character (the model file alone; its textures are checked when it is loaded).
pub const MAX_CHARACTER_BYTES: u64 = 80 * 1024 * 1024;
/// An HTML panel above this size is refused (its images and scripts sit next to it, in the folder).
pub const MAX_PANEL_BYTES: u64 = 512 * 1024;
const MAX_ID_LEN: usize = 40;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    id: String,
    name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    styles: Option<String>,
    #[serde(default)]
    decks: Vec<DeckEntry>,
    #[serde(default)]
    venues: Vec<VenueEntry>,
    #[serde(default)]
    characters: Vec<CharacterEntry>,
    #[serde(default)]
    pads: Vec<ModelEntry>,
    #[serde(default)]
    notes: Vec<ModelEntry>,
    #[serde(default)]
    panels: Vec<PanelEntry>,
}

/// An HTML panel: a page of the mod, shown full screen in its own sandbox (see `ModPanel`).
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct PanelEntry {
    id: String,
    name: String,
    file: String,
}

/// A panel of an active mod. `key` is `mod:<mod id>:<entry id>`; `path` is the page's file.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModPanel {
    pub key: String,
    pub name: String,
    /// Name of the mod that brings it.
    pub mod_name: String,
    pub path: String,
}

/// A model of one piece: a pad (its part that sinks is the node named `cap`) or a note (its
/// first mesh is the head of the note). See `scene/pads` and `game/highway` in the app.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct ModelEntry {
    id: String,
    name: String,
    file: String,
}

/// A character (a PMX model with its textures in the mod folder). `height` is how tall it
/// stands in the scene, in the scene's units (default 2.9, the height of the built-in DJs).
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct CharacterEntry {
    id: String,
    name: String,
    file: String,
    #[serde(default)]
    height: Option<f32>,
}

/// A turntable model. `platter` is where the record sits, in the model's own units (the
/// deck stands on y = 0, centred on its foot); without it the default place is used.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct DeckEntry {
    id: String,
    name: String,
    file: String,
    #[serde(default)]
    platter: Option<[f32; 3]>,
}

/// A venue model. `screen` is where the video of the map goes (see `ScreenPlace` in the app).
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct VenueEntry {
    id: String,
    name: String,
    file: String,
    screen: ScreenAnchor,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ScreenAnchor {
    pub y: f32,
    pub z: f32,
    /// Width and height of the video; without it the video is framed on posts.
    #[serde(default)]
    pub fill: Option<[f32; 2]>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModInfo {
    /// Empty when the manifest could not be read.
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    /// Name of the folder in the mods folder.
    pub folder: String,
    /// Switched on in the settings.
    pub enabled: bool,
    /// Applied in this session: on, valid, and not in safe mode.
    pub active: bool,
    /// Why the mod cannot be loaded: a message key with its values (see `text.rs`).
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModStyle {
    pub id: String,
    pub css: String,
}

/// A 3D model of an active mod. `key` (`mod:<mod id>:<entry id>`) is the id that the look
/// and the cosmetics use.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModModel {
    pub key: String,
    /// `deck` or `venue`.
    pub kind: String,
    pub name: String,
    /// Name of the mod that brings it.
    pub mod_name: String,
    /// Absolute path of the model file (`.glb` or `.pmx`).
    pub path: String,
    /// Absolute path of the mod folder: the textures of a character must stay inside it.
    pub root: String,
    pub platter: Option<[f32; 3]>,
    pub screen: Option<ScreenAnchor>,
    pub height: Option<f32>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModsStatus {
    pub safe_mode: bool,
    pub folder: String,
    pub mods: Vec<ModInfo>,
    /// Stylesheets of the active mods, in folder order.
    pub styles: Vec<ModStyle>,
    /// 3D models of the active mods, in folder order.
    pub models: Vec<ModModel>,
    /// HTML panels of the active mods, in folder order.
    pub panels: Vec<ModPanel>,
}

/// Lowercase letters, digits and `-`, not at the ends, at most 40 characters.
pub fn valid_id(id: &str) -> bool {
    let ok_char = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-';
    !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && !id.starts_with('-')
        && !id.ends_with('-')
        && id.bytes().all(ok_char)
}

pub fn is_safe_mode(args: &[String]) -> bool {
    args.iter().any(|a| a == SAFE_MODE_FLAG)
}

pub fn safe_mode() -> bool {
    is_safe_mode(&std::env::args().collect::<Vec<_>>())
}

/// The mods folder, created if missing.
pub fn mods_dir(base: &Path) -> Result<PathBuf, String> {
    let dir = base.join(MODS_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| msg("cannotCreate", &[&dir.display(), &e]))?;
    Ok(dir)
}

/// What an active mod adds to the app.
#[derive(Default)]
pub struct Applied {
    pub styles: Vec<ModStyle>,
    pub models: Vec<ModModel>,
    pub panels: Vec<ModPanel>,
}

/// A path given by a mod: relative, inside its folder, with the wanted extension, an existing
/// file no bigger than `max`.
fn inside(folder: &Path, rel: &str, ext: &str, max: u64) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    let plain = rel_path
        .components()
        .all(|c| matches!(c, Component::Normal(_)));
    let right_ext = rel_path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case(ext));
    if rel.is_empty() || !plain || !right_ext {
        return Err(msg("modFilePath", &[&rel, &ext]));
    }
    let path = folder.join(rel_path);
    let len = std::fs::metadata(&path)
        .map_err(|_| msg("modFileMissing", &[&rel]))?
        .len();
    if len > max {
        return Err(msg("modFileTooBig", &[&rel]));
    }
    Ok(path)
}

/// Checks the entries of one kind: ids valid and unique in the mod, files present.
fn check_entry(id: &str, seen: &mut Vec<String>) -> Result<(), String> {
    if !valid_id(id) {
        return Err(msg("modInvalidId", &[&id]));
    }
    if seen.iter().any(|s| s == id) {
        return Err(msg("modDuplicateEntry", &[&id]));
    }
    seen.push(id.to_string());
    Ok(())
}

/// Reads one mod folder: its manifest, its stylesheet, and its models.
fn read_mod(folder: &Path) -> Result<(Manifest, Applied), String> {
    let name = folder
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let file = folder.join(MANIFEST_FILE);
    let text = match std::fs::read_to_string(&file) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(msg("modNoManifest", &[&name]))
        }
        Err(e) => return Err(msg("cannotRead", &[&file.display(), &e])),
    };
    let manifest: Manifest =
        serde_json::from_str(&text).map_err(|e| msg("modInvalidManifest", &[&name, &e]))?;
    if !valid_id(&manifest.id) {
        return Err(msg("modInvalidId", &[&manifest.id]));
    }
    let mut applied = Applied::default();
    if let Some(rel) = &manifest.styles {
        let path = inside(folder, rel, "css", MAX_STYLE_BYTES)?;
        let css = std::fs::read_to_string(&path)
            .map_err(|e| msg("cannotRead", &[&path.display(), &e]))?;
        applied.styles.push(ModStyle {
            id: manifest.id.clone(),
            css,
        });
    }
    let mut seen = Vec::new();
    for d in &manifest.decks {
        check_entry(&d.id, &mut seen)?;
        let path = inside(folder, &d.file, "glb", MAX_MODEL_BYTES)?;
        let draft = Draft {
            kind: "deck",
            id: &d.id,
            name: &d.name,
            path: &path,
            platter: d.platter,
            screen: None,
            height: None,
        };
        applied.models.push(model_of(&manifest, folder, draft));
    }
    for v in &manifest.venues {
        check_entry(&v.id, &mut seen)?;
        if v.screen.fill.is_some_and(|f| f.iter().any(|x| *x <= 0.0)) {
            return Err(msg("modInvalidScreen", &[&v.id]));
        }
        let path = inside(folder, &v.file, "glb", MAX_MODEL_BYTES)?;
        let draft = Draft {
            kind: "venue",
            id: &v.id,
            name: &v.name,
            path: &path,
            platter: None,
            screen: Some(v.screen.clone()),
            height: None,
        };
        applied.models.push(model_of(&manifest, folder, draft));
    }
    for (list, kind) in [(&manifest.pads, "pad"), (&manifest.notes, "note")] {
        for e in list {
            check_entry(&e.id, &mut seen)?;
            let path = inside(folder, &e.file, "glb", MAX_MODEL_BYTES)?;
            let draft = Draft {
                kind,
                id: &e.id,
                name: &e.name,
                path: &path,
                platter: None,
                screen: None,
                height: None,
            };
            applied.models.push(model_of(&manifest, folder, draft));
        }
    }
    for p in &manifest.panels {
        check_entry(&p.id, &mut seen)?;
        let path = inside(folder, &p.file, "html", MAX_PANEL_BYTES)?;
        applied.panels.push(ModPanel {
            key: format!("mod:{}:{}", manifest.id, p.id),
            name: p.name.clone(),
            mod_name: manifest.name.clone(),
            path: path.display().to_string(),
        });
    }
    for c in &manifest.characters {
        check_entry(&c.id, &mut seen)?;
        if c.height.is_some_and(|h| h <= 0.0) {
            return Err(msg("modInvalidHeight", &[&c.id]));
        }
        let path = inside(folder, &c.file, "pmx", MAX_CHARACTER_BYTES)?;
        let draft = Draft {
            kind: "character",
            id: &c.id,
            name: &c.name,
            path: &path,
            platter: None,
            screen: None,
            height: c.height,
        };
        applied.models.push(model_of(&manifest, folder, draft));
    }
    Ok((manifest, applied))
}

/// One model of a mod, before it is named after the mod.
struct Draft<'a> {
    kind: &'static str,
    id: &'a str,
    name: &'a str,
    path: &'a Path,
    platter: Option<[f32; 3]>,
    screen: Option<ScreenAnchor>,
    height: Option<f32>,
}

fn model_of(m: &Manifest, folder: &Path, d: Draft) -> ModModel {
    ModModel {
        key: format!("mod:{}:{}", m.id, d.id),
        kind: d.kind.to_string(),
        name: d.name.to_string(),
        mod_name: m.name.clone(),
        path: d.path.display().to_string(),
        root: folder.display().to_string(),
        platter: d.platter,
        screen: d.screen,
        height: d.height,
    }
}

/// Lists the mods in `dir` (folders in name order) and collects what the active ones add. A
/// broken mod is listed with its error and never stops the others.
pub fn scan(dir: &Path, enabled: &[String], safe_mode: bool) -> (Vec<ModInfo>, Applied) {
    let mut folders: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default();
    folders.sort();

    let mut mods = Vec::new();
    let mut all = Applied::default();
    let mut seen: Vec<String> = Vec::new();
    for folder in folders {
        let folder_name = folder
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let mut info = ModInfo {
            id: String::new(),
            name: folder_name.clone(),
            version: String::new(),
            author: String::new(),
            description: String::new(),
            folder: folder_name,
            enabled: false,
            active: false,
            error: None,
        };
        match read_mod(&folder) {
            Err(e) => info.error = Some(e),
            Ok((m, applied)) => {
                info.id = m.id.clone();
                info.name = m.name.clone();
                info.version = m.version.clone();
                info.author = m.author.clone();
                info.description = m.description.clone();
                if seen.contains(&m.id) {
                    info.error = Some(msg("modDuplicateId", &[&m.id]));
                }
                seen.push(m.id.clone());
                info.enabled = enabled.contains(&m.id);
                info.active = info.enabled && !safe_mode && info.error.is_none();
                if info.active {
                    all.styles.extend(applied.styles);
                    all.models.extend(applied.models);
                    all.panels.extend(applied.panels);
                }
            }
        }
        mods.push(info);
    }
    (mods, all)
}

fn status(app: &AppHandle) -> Result<ModsStatus, String> {
    let base = paths::spinback_dir(app)?;
    let settings = settings::load(&base);
    let dir = mods_dir(&base)?;
    let safe = safe_mode();
    let (mods, applied) = scan(&dir, &settings.enabled_mods, safe);
    Ok(ModsStatus {
        safe_mode: safe,
        folder: dir.display().to_string(),
        mods,
        styles: applied.styles,
        models: applied.models,
        panels: applied.panels,
    })
}

/// The mods, their state, and what to apply now.
#[tauri::command]
pub fn mods_status(app: AppHandle) -> Result<ModsStatus, String> {
    status(&app)
}

/// Switches a mod on or off (kept in the settings) and returns the new state.
#[tauri::command]
pub fn mods_set_enabled(app: AppHandle, id: String, enabled: bool) -> Result<ModsStatus, String> {
    if !valid_id(&id) {
        return Err(msg("modInvalidId", &[&id]));
    }
    let base = paths::spinback_dir(&app)?;
    let mut s = settings::load(&base);
    s.enabled_mods.retain(|m| *m != id);
    if enabled {
        s.enabled_mods.push(id);
    }
    settings::save(&base, &s)?;
    status(&app)
}

/// Opens the mods folder in Explorer.
#[tauri::command]
pub fn mods_open_folder(app: AppHandle) -> Result<(), String> {
    let dir = mods_dir(&paths::spinback_dir(&app)?)?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| msg("cannotOpen", &[&dir.display(), &e]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn fixture() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let mods = tmp.path();
        write(
            &mods.join("a-theme/mod.json"),
            r#"{"id":"night-theme","name":"Notte","styles":"css/theme.css"}"#,
        );
        write(&mods.join("a-theme/css/theme.css"), "body { color: red; }");
        write(
            &mods.join("b-plain/mod.json"),
            r#"{"id":"plain","name":"Piana"}"#,
        );
        write(
            &mods.join("c-bad-id/mod.json"),
            r#"{"id":"Bad Id","name":"x"}"#,
        );
        write(
            &mods.join("d-escape/mod.json"),
            r#"{"id":"escape","name":"x","styles":"../secret.css"}"#,
        );
        write(
            &mods.join("e-no-file/mod.json"),
            r#"{"id":"no-file","name":"x","styles":"none.css"}"#,
        );
        write(&mods.join("f-no-manifest/readme.txt"), "x");
        write(
            &mods.join("g-dup/mod.json"),
            r#"{"id":"night-theme","name":"Copia"}"#,
        );
        write(&mods.join("h-broken/mod.json"), "{ not json");
        tmp
    }

    fn error_key(e: &Option<String>) -> &str {
        e.as_deref().unwrap().split('\u{1f}').next().unwrap()
    }

    #[test]
    fn ids_are_short_lowercase_slugs() {
        assert!(valid_id("night-theme"));
        assert!(valid_id("a1"));
        assert!(!valid_id(""));
        assert!(!valid_id("-x"));
        assert!(!valid_id("x-"));
        assert!(!valid_id("Bad Id"));
        assert!(!valid_id("../x"));
        assert!(!valid_id(&"a".repeat(MAX_ID_LEN + 1)));
    }

    #[test]
    fn enabled_valid_mods_are_applied_and_the_rest_reported() {
        let tmp = fixture();
        let (mods, applied) = scan(tmp.path(), &["night-theme".to_string()], false);
        let by_folder = |f: &str| mods.iter().find(|m| m.folder == f).unwrap();

        let theme = by_folder("a-theme");
        assert!(theme.enabled && theme.active && theme.error.is_none());
        assert_eq!(theme.name, "Notte");
        assert_eq!(
            applied.styles,
            vec![ModStyle {
                id: "night-theme".into(),
                css: "body { color: red; }".into(),
            }]
        );

        assert!(!by_folder("b-plain").enabled);
        assert!(!by_folder("b-plain").active);
        assert_eq!(error_key(&by_folder("c-bad-id").error), "\u{1}modInvalidId");
        assert_eq!(error_key(&by_folder("d-escape").error), "\u{1}modFilePath");
        assert_eq!(
            error_key(&by_folder("e-no-file").error),
            "\u{1}modFileMissing"
        );
        assert_eq!(
            error_key(&by_folder("f-no-manifest").error),
            "\u{1}modNoManifest"
        );
        assert_eq!(error_key(&by_folder("g-dup").error), "\u{1}modDuplicateId");
        assert_eq!(
            error_key(&by_folder("h-broken").error),
            "\u{1}modInvalidManifest"
        );
    }

    #[test]
    fn safe_mode_applies_nothing() {
        let tmp = fixture();
        let (mods, applied) = scan(tmp.path(), &["night-theme".to_string()], true);
        assert!(applied.styles.is_empty());
        assert!(applied.models.is_empty());
        let theme = mods.iter().find(|m| m.folder == "a-theme").unwrap();
        assert!(theme.enabled && !theme.active);
    }

    #[test]
    fn the_flag_is_read_from_the_arguments() {
        assert!(is_safe_mode(&["Spinback.exe".into(), "--safe-mode".into()]));
        assert!(!is_safe_mode(&["Spinback.exe".into(), "--safe".into()]));
    }

    #[test]
    fn oversized_stylesheets_are_refused() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("big/mod.json"),
            r#"{"id":"big","name":"x","styles":"b.css"}"#,
        );
        let big = vec![b'a'; MAX_STYLE_BYTES as usize + 1];
        std::fs::write(tmp.path().join("big/b.css"), big).unwrap();
        let (mods, applied) = scan(tmp.path(), &["big".to_string()], false);
        assert!(applied.styles.is_empty());
        assert_eq!(error_key(&mods[0].error), "\u{1}modFileTooBig");
    }

    #[test]
    fn models_come_with_their_key_and_anchors() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("pack/mod.json"),
            r#"{"id":"pack","name":"Pacchetto",
                "decks":[{"id":"deck","name":"Mio","file":"deck.glb","platter":[0,0.4,0]}],
                "venues":[{"id":"stage","name":"Palco","file":"stage.glb",
                           "screen":{"y":2.4,"z":-4,"fill":[6,3.4]}}]}"#,
        );
        write(&tmp.path().join("pack/deck.glb"), "glTF");
        write(&tmp.path().join("pack/stage.glb"), "glTF");
        let (mods, applied) = scan(tmp.path(), &["pack".to_string()], false);
        assert!(mods[0].error.is_none(), "{:?}", mods[0].error);
        let [deck, venue] = applied.models.as_slice() else {
            panic!("two models expected")
        };
        assert_eq!(deck.key, "mod:pack:deck");
        assert_eq!(deck.kind, "deck");
        assert_eq!(deck.platter, Some([0.0, 0.4, 0.0]));
        assert_eq!(venue.kind, "venue");
        assert_eq!(
            venue.screen,
            Some(ScreenAnchor {
                y: 2.4,
                z: -4.0,
                fill: Some([6.0, 3.4]),
            })
        );
        assert!(deck.path.ends_with("deck.glb"));
    }

    #[test]
    fn bad_models_break_only_their_mod() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("wrong-ext/mod.json"),
            r#"{"id":"wrong-ext","name":"x","decks":[{"id":"d","name":"x","file":"d.obj"}]}"#,
        );
        write(
            &tmp.path().join("twice/mod.json"),
            r#"{"id":"twice","name":"x",
                "decks":[{"id":"d","name":"x","file":"d.glb"}],
                "venues":[{"id":"d","name":"x","file":"v.glb","screen":{"y":1,"z":1}}]}"#,
        );
        write(&tmp.path().join("twice/d.glb"), "glTF");
        write(&tmp.path().join("twice/v.glb"), "glTF");
        write(
            &tmp.path().join("no-screen/mod.json"),
            r#"{"id":"no-screen","name":"x","venues":[{"id":"v","name":"x","file":"v.glb","screen":{"y":1}}]}"#,
        );
        let (mods, applied) = scan(
            tmp.path(),
            &["wrong-ext".into(), "twice".into(), "no-screen".into()],
            false,
        );
        assert!(applied.models.is_empty());
        let err =
            |f: &str| error_key(&mods.iter().find(|m| m.folder == f).unwrap().error).to_string();
        assert_eq!(err("wrong-ext"), "\u{1}modFilePath");
        assert_eq!(err("twice"), "\u{1}modDuplicateEntry");
        assert_eq!(err("no-screen"), "\u{1}modInvalidManifest");
    }

    #[test]
    fn characters_come_with_their_folder_and_height() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("pack/mod.json"),
            r#"{"id":"pack","name":"Pacchetto",
                "characters":[{"id":"ch","name":"Ch","file":"PMX/c.pmx","height":2.8}]}"#,
        );
        write(&tmp.path().join("pack/PMX/c.pmx"), "pmx");
        let (mods, applied) = scan(tmp.path(), &["pack".to_string()], false);
        assert!(mods[0].error.is_none(), "{:?}", mods[0].error);
        let [ch] = applied.models.as_slice() else {
            panic!("one character expected")
        };
        assert_eq!(ch.kind, "character");
        assert_eq!(ch.key, "mod:pack:ch");
        assert_eq!(ch.height, Some(2.8));
        assert!(ch.root.ends_with("pack"));
        assert!(ch.path.ends_with("c.pmx"));
    }

    #[test]
    fn pads_and_notes_come_as_models() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("pack/mod.json"),
            r#"{"id":"pack","name":"Pacchetto",
                "pads":[{"id":"btn","name":"Tasto","file":"btn.glb"}],
                "notes":[{"id":"nota","name":"Moneta","file":"nota.glb"}]}"#,
        );
        write(&tmp.path().join("pack/btn.glb"), "glTF");
        write(&tmp.path().join("pack/nota.glb"), "glTF");
        let (mods, applied) = scan(tmp.path(), &["pack".to_string()], false);
        assert!(mods[0].error.is_none(), "{:?}", mods[0].error);
        let kinds: Vec<(&str, &str)> = applied
            .models
            .iter()
            .map(|m| (m.kind.as_str(), m.key.as_str()))
            .collect();
        assert_eq!(
            kinds,
            vec![("pad", "mod:pack:btn"), ("note", "mod:pack:nota")]
        );
    }

    /// The examples in docs/mods/esempi are valid mods: they load, and their models come out.
    /// The character has no PMX file in the repo: it must fail for that reason only.
    #[test]
    fn examples_load() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/mods/esempi");
        let ids = [
            "tema-neon",
            "giradischi-cubo",
            "palco-semplice",
            "pulsanti-diamante",
            "note-stella",
            "personaggio-pmx",
            "pannello-ciao",
        ];
        let enabled: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
        let (mods, applied) = scan(&dir, &enabled, false);
        assert_eq!(mods.len(), ids.len(), "{mods:?}");
        for m in &mods {
            // A mod whose manifest fails has no id: it is told apart by its folder.
            if m.folder == "personaggio-pmx" {
                let err = m.error.as_deref().unwrap_or_default();
                assert!(err.contains("modFileMissing"), "{err}");
            } else {
                assert!(m.error.is_none(), "{}: {:?}", m.folder, m.error);
                assert!(m.active, "{}", m.folder);
            }
        }
        let keys: Vec<&str> = applied.models.iter().map(|m| m.key.as_str()).collect();
        for key in [
            "mod:giradischi-cubo:cubo",
            "mod:palco-semplice:palco",
            "mod:pulsanti-diamante:diamante",
            "mod:note-stella:stella",
        ] {
            assert!(keys.contains(&key), "{key} in {keys:?}");
        }
        assert_eq!(applied.styles.len(), 1);
        assert_eq!(applied.panels.len(), 1);
        assert_eq!(applied.panels[0].key, "mod:pannello-ciao:ciao");
    }

    #[test]
    fn panels_are_html_files_inside_the_mod() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("pan/mod.json"),
            r#"{"id":"pan","name":"Pannelli",
                "panels":[{"id":"ciao","name":"Ciao","file":"ciao.html"}]}"#,
        );
        write(&tmp.path().join("pan/ciao.html"), "<!doctype html>");
        let (mods, applied) = scan(tmp.path(), &["pan".to_string()], false);
        assert!(mods[0].error.is_none(), "{:?}", mods[0].error);
        assert_eq!(applied.panels.len(), 1);
        assert_eq!(applied.panels[0].key, "mod:pan:ciao");
        assert_eq!(applied.panels[0].mod_name, "Pannelli");
    }

    #[test]
    fn a_panel_must_be_html() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("pan/mod.json"),
            r#"{"id":"pan","name":"Pannelli",
                "panels":[{"id":"ciao","name":"Ciao","file":"ciao.js"}]}"#,
        );
        write(&tmp.path().join("pan/ciao.js"), "x");
        let (mods, applied) = scan(tmp.path(), &["pan".to_string()], false);
        let err = mods[0].error.clone().unwrap_or_default();
        assert!(err.contains("modFilePath"), "{err}");
        assert!(applied.panels.is_empty());
    }
}
