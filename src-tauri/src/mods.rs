//! Mods (M20). A mod is a folder in `%APPDATA%/Spinback/mods/<folder>/` with a `mod.json`:
//!
//! ```json
//! { "id": "night-theme", "name": "Notte", "version": "1.0", "author": "...",
//!   "description": "...", "styles": "css/theme.css" }
//! ```
//!
//! `id` is the name the mod is switched on and off by (lowercase letters, digits, `-`).
//! `styles` (optional) is a CSS file inside the folder, added to the interface when the mod
//! is on. The on/off state is kept in `settings.json` (`enabledMods`). With the flag
//! `--safe-mode` no mod is applied, so a bad one can be switched off from the screen.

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

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModsStatus {
    pub safe_mode: bool,
    pub folder: String,
    pub mods: Vec<ModInfo>,
    /// Stylesheets of the active mods, in folder order.
    pub styles: Vec<ModStyle>,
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

/// Reads one mod folder: its manifest, and its stylesheet if it has one.
fn read_mod(folder: &Path) -> Result<(Manifest, Option<String>), String> {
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
    let css = match &manifest.styles {
        Some(rel) => Some(read_styles(folder, rel)?),
        None => None,
    };
    Ok((manifest, css))
}

/// A stylesheet path must stay inside the mod folder and end in `.css`.
fn read_styles(folder: &Path, rel: &str) -> Result<String, String> {
    let rel_path = Path::new(rel);
    let inside = rel_path
        .components()
        .all(|c| matches!(c, Component::Normal(_)));
    let is_css = rel_path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("css"));
    if rel.is_empty() || !inside || !is_css {
        return Err(msg("modStylesPath", &[&rel]));
    }
    let path = folder.join(rel_path);
    let len = std::fs::metadata(&path)
        .map_err(|_| msg("modStylesMissing", &[&rel]))?
        .len();
    if len > MAX_STYLE_BYTES {
        return Err(msg("modStylesTooBig", &[&rel]));
    }
    std::fs::read_to_string(&path).map_err(|e| msg("cannotRead", &[&path.display(), &e]))
}

/// Lists the mods in `dir` (folders in name order) and collects the stylesheets of the active
/// ones. A broken mod is listed with its error and never stops the others.
pub fn scan(dir: &Path, enabled: &[String], safe_mode: bool) -> (Vec<ModInfo>, Vec<ModStyle>) {
    let mut folders: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default();
    folders.sort();

    let mut mods = Vec::new();
    let mut styles = Vec::new();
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
            Ok((m, css)) => {
                info.id = m.id.clone();
                info.name = m.name;
                info.version = m.version;
                info.author = m.author;
                info.description = m.description;
                if seen.contains(&m.id) {
                    info.error = Some(msg("modDuplicateId", &[&m.id]));
                }
                seen.push(m.id.clone());
                info.enabled = enabled.contains(&m.id);
                info.active = info.enabled && !safe_mode && info.error.is_none();
                if let (true, Some(css)) = (info.active, css) {
                    styles.push(ModStyle { id: m.id, css });
                }
            }
        }
        mods.push(info);
    }
    (mods, styles)
}

fn status(app: &AppHandle) -> Result<ModsStatus, String> {
    let base = paths::spinback_dir(app)?;
    let settings = settings::load(&base);
    let dir = mods_dir(&base)?;
    let safe = safe_mode();
    let (mods, styles) = scan(&dir, &settings.enabled_mods, safe);
    Ok(ModsStatus {
        safe_mode: safe,
        folder: dir.display().to_string(),
        mods,
        styles,
    })
}

/// The mods, their state, and the stylesheets to apply now.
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
        let (mods, styles) = scan(tmp.path(), &["night-theme".to_string()], false);
        let by_folder = |f: &str| mods.iter().find(|m| m.folder == f).unwrap();

        let theme = by_folder("a-theme");
        assert!(theme.enabled && theme.active && theme.error.is_none());
        assert_eq!(theme.name, "Notte");
        assert_eq!(
            styles,
            vec![ModStyle {
                id: "night-theme".into(),
                css: "body { color: red; }".into(),
            }]
        );

        assert!(!by_folder("b-plain").enabled);
        assert!(!by_folder("b-plain").active);
        assert_eq!(error_key(&by_folder("c-bad-id").error), "\u{1}modInvalidId");
        assert_eq!(
            error_key(&by_folder("d-escape").error),
            "\u{1}modStylesPath"
        );
        assert_eq!(
            error_key(&by_folder("e-no-file").error),
            "\u{1}modStylesMissing"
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
        let (mods, styles) = scan(tmp.path(), &["night-theme".to_string()], true);
        assert!(styles.is_empty());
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
        let (mods, styles) = scan(tmp.path(), &["big".to_string()], false);
        assert!(styles.is_empty());
        assert_eq!(error_key(&mods[0].error), "\u{1}modStylesTooBig");
    }
}
