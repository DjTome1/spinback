//! Map library: scans the user's folders for osu!mania difficulties.
//!
//! - `.osu` files in folders and `.osu` entries inside `.osz` archives are read in place
//!   (archives are NOT extracted at scan time: see `extract_osz`, used on demand).
//! - Only a summary is kept (header fields, BPM range, note count); full parsing is done
//!   by the TypeScript parser when a map is opened.
//! - Results are cached in `library-index.json`, keyed by path + mtime + size, so later
//!   scans only re-read changed files.
//! - Difficulties are identified by the MD5 of the `.osu` file: the same difficulty found
//!   both in a folder and in an archive is listed once (folder copy preferred).
//!
//! Source files are never modified.

use crate::mirror::downloaded_set_id;
use crate::text::msg;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Instant, UNIX_EPOCH};
use walkdir::WalkDir;

pub const INDEX_FILE: &str = "library-index.json";
pub const INDEX_VERSION: u32 = 3;
/// Video formats the WebView plays (same list as `videoSync.ts`).
const VIDEO_EXTENSIONS: &[&str] = &["mp4", "m4v", "webm", "mov"];
const MANIA_MODE: i64 = 3;
/// Folder depth searched below each root (Songs/<set>/<file>.osu, plus some nesting).
const MAX_SCAN_DEPTH: usize = 4;
/// Max problems reported to the UI.
const MAX_REPORTED_ERRORS: usize = 100;
/// A single `.osu` larger than this is treated as corrupt.
const MAX_OSU_BYTES: u64 = 64 * 1024 * 1024;
const EXTRACTED_MARKER: &str = ".spinback-extracted";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Source {
    Folder { osu_path: String },
    Osz { osz_path: String, entry: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BeatmapEntry {
    /// MD5 of the `.osu` file (diffId); maps made in Spinback have their own stable id, so
    /// that correcting their title or timing does not orphan charts and records.
    pub id: String,
    /// Made in Spinback (`created.rs`).
    pub created: bool,
    /// BeatmapSetID, or a hash of the containing folder/archive when missing.
    pub song_id: String,
    pub source: Source,
    pub format_version: u32,
    pub title: String,
    pub title_unicode: String,
    pub artist: String,
    pub artist_unicode: String,
    pub creator: String,
    pub version: String,
    pub beatmap_id: i64,
    pub beatmap_set_id: i64,
    pub key_count: u32,
    pub overall_difficulty: f64,
    pub hp_drain_rate: f64,
    pub audio_filename: String,
    pub preview_time: i64,
    pub background: Option<String>,
    /// The map has a video the app can play, and its file is really there.
    pub has_video: bool,
    pub bpm_min: f64,
    pub bpm_max: f64,
    /// BPM covering the longest time span.
    pub bpm_main: f64,
    pub note_count: u32,
    pub hold_count: u32,
    pub length_ms: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
struct FileRecord {
    mtime: u64,
    size: u64,
    beatmaps: Vec<BeatmapEntry>,
    non_mania: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LibraryIndex {
    version: u32,
    files: BTreeMap<String, FileRecord>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScanStats {
    pub roots: Vec<String>,
    pub missing_roots: Vec<String>,
    pub osu_files: usize,
    pub osz_files: usize,
    pub from_cache: usize,
    pub parsed: usize,
    pub mania: usize,
    pub non_mania: usize,
    pub duplicates: usize,
    pub errors: Vec<String>,
    pub elapsed_ms: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub entries: Vec<BeatmapEntry>,
    pub stats: ScanStats,
}

/// Light row for the library list (the full entry is fetched on selection).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ListItem {
    pub id: String,
    pub created: bool,
    pub song_id: String,
    pub title: String,
    pub title_unicode: String,
    pub artist: String,
    pub artist_unicode: String,
    pub creator: String,
    pub version: String,
    pub key_count: u32,
    pub bpm_main: f64,
    pub note_count: u32,
    pub length_ms: i64,
    /// True if the difficulty only exists inside an `.osz` (extracted on demand).
    pub in_archive: bool,
    /// Background image and audio file names (cover and preview in the map selection).
    pub background: Option<String>,
    pub has_video: bool,
    pub audio_filename: String,
    pub preview_time: i64,
}

impl From<&BeatmapEntry> for ListItem {
    fn from(e: &BeatmapEntry) -> Self {
        Self {
            id: e.id.clone(),
            created: e.created,
            song_id: e.song_id.clone(),
            title: e.title.clone(),
            title_unicode: e.title_unicode.clone(),
            artist: e.artist.clone(),
            artist_unicode: e.artist_unicode.clone(),
            creator: e.creator.clone(),
            version: e.version.clone(),
            key_count: e.key_count,
            bpm_main: e.bpm_main,
            note_count: e.note_count,
            length_ms: e.length_ms,
            in_archive: matches!(e.source, Source::Osz { .. }),
            background: e.background.clone(),
            has_video: e.has_video,
            audio_filename: e.audio_filename.clone(),
            preview_time: e.preview_time,
        }
    }
}

/// What the UI receives: list rows + scan statistics.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LibraryView {
    pub items: Vec<ListItem>,
    pub stats: ScanStats,
}

impl From<LibrarySnapshot> for LibraryView {
    fn from(s: LibrarySnapshot) -> Self {
        Self {
            items: s.entries.iter().map(ListItem::from).collect(),
            stats: s.stats,
        }
    }
}

// ------------------------------------------------------------------ .osu summary

/// Header + light statistics of an `.osu` file. `None` if it is not an `.osu` file.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct OsuSummary {
    pub format_version: u32,
    pub mode: i64,
    pub fields: HashMap<String, String>,
    pub background: Option<String>,
    pub video: Option<String>,
    pub bpm_min: f64,
    pub bpm_max: f64,
    pub bpm_main: f64,
    pub note_count: u32,
    pub hold_count: u32,
    pub length_ms: i64,
}

impl OsuSummary {
    fn get(&self, key: &str) -> &str {
        self.fields.get(key).map(String::as_str).unwrap_or("")
    }
    fn num(&self, key: &str, fallback: f64) -> f64 {
        self.get(key).trim().parse().unwrap_or(fallback)
    }
}

/// Parses what the library needs. Mirrors the TS parser for the header fields.
pub fn summarize_osu(text: &str) -> Option<OsuSummary> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let header = lines.next()?;
    let format_version: u32 = header
        .strip_prefix("osu file format v")?
        .trim()
        .parse()
        .ok()?;

    let mut s = OsuSummary {
        format_version,
        ..Default::default()
    };
    let mut section = "";
    // (time, beat length) of red lines.
    let mut red: Vec<(f64, f64)> = Vec::new();
    let mut last_time: i64 = 0;
    for line in lines {
        if line.starts_with("//") {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = &line[1..line.len() - 1];
            continue;
        }
        match section {
            "General" | "Metadata" | "Difficulty" => {
                if let Some((k, v)) = line.split_once(':') {
                    s.fields.insert(k.trim().to_string(), v.trim().to_string());
                }
            }
            "Events" => {
                let f: Vec<&str> = line.splitn(4, ',').collect();
                if f.len() < 3 {
                    continue;
                }
                let name = f[2].trim().trim_matches('"').trim();
                let kind = f[0].trim();
                if name.is_empty() {
                    continue;
                }
                if kind == "0" && f[1].trim() == "0" {
                    s.background.get_or_insert_with(|| name.to_string());
                } else if kind == "1" || kind.eq_ignore_ascii_case("video") {
                    s.video.get_or_insert_with(|| name.to_string());
                }
            }
            "TimingPoints" => {
                let f: Vec<&str> = line.split(',').collect();
                let (Some(t), Some(bl)) = (
                    f.first().and_then(|v| v.trim().parse::<f64>().ok()),
                    f.get(1).and_then(|v| v.trim().parse::<f64>().ok()),
                ) else {
                    continue;
                };
                let uninherited = f.get(6).map(|v| v.trim() == "1").unwrap_or(true);
                if uninherited && bl > 0.0 {
                    red.push((t, bl));
                }
            }
            "HitObjects" => {
                let f: Vec<&str> = line.split(',').collect();
                let (Some(t), Some(ty)) = (
                    f.get(2).and_then(|v| v.trim().parse::<f64>().ok()),
                    f.get(3).and_then(|v| v.trim().parse::<i64>().ok()),
                ) else {
                    continue;
                };
                s.note_count += 1;
                let mut end = t as i64;
                if ty & 128 != 0 {
                    if let Some(e) = f
                        .get(5)
                        .and_then(|v| v.split(':').next())
                        .and_then(|v| v.trim().parse::<f64>().ok())
                    {
                        if e > t {
                            s.hold_count += 1;
                            end = e as i64;
                        }
                    }
                }
                last_time = last_time.max(end);
            }
            _ => {}
        }
    }
    s.mode = s.num("Mode", 0.0) as i64;
    s.length_ms = last_time;

    red.sort_by(|a, b| a.0.total_cmp(&b.0));
    if !red.is_empty() {
        let bpms: Vec<f64> = red.iter().map(|(_, bl)| 60000.0 / bl).collect();
        s.bpm_min = bpms.iter().copied().fold(f64::INFINITY, f64::min);
        s.bpm_max = bpms.iter().copied().fold(0.0, f64::max);
        // Main BPM: the one covering the longest span up to the last object.
        let end = (last_time as f64).max(red.last().map(|r| r.0).unwrap_or(0.0));
        let mut spans: Vec<(f64, f64)> = Vec::new();
        for (i, (t, _)) in red.iter().enumerate() {
            let next = red.get(i + 1).map(|r| r.0).unwrap_or(end);
            spans.push(((bpms[i] * 100.0).round() / 100.0, (next - t).max(0.0)));
        }
        let mut total: Vec<(f64, f64)> = Vec::new();
        for (bpm, span) in spans {
            match total.iter_mut().find(|(b, _)| *b == bpm) {
                Some(e) => e.1 += span,
                None => total.push((bpm, span)),
            }
        }
        s.bpm_main = total
            .iter()
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .map(|e| e.0)
            .unwrap_or(s.bpm_min);
    }
    Some(s)
}

/// Ids of the maps made in Spinback: 32 hex digits, as an MD5.
pub fn is_created_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `songId` (and charts folder) of a map made in Spinback.
pub fn created_song_id(id: &str) -> String {
    format!("c{}", &id[..12])
}

pub fn md5_hex(bytes: &[u8]) -> String {
    format!("{:x}", md5::compute(bytes))
}

/// The path of the video if the app can play it (lower case, `/` separators).
fn playable_video(summary: &OsuSummary) -> Option<String> {
    let rel = safe_relative(summary.video.as_deref()?)?;
    let name = rel.to_string_lossy().replace('\\', "/").to_lowercase();
    let ext = name.rsplit('.').next()?;
    VIDEO_EXTENSIONS.contains(&ext).then_some(name)
}

/// `has_file` tells whether a file (lower case path) is next to the difficulty.
fn entry_from(
    summary: &OsuSummary,
    id: String,
    source: Source,
    container: &str,
    has_file: impl Fn(&str) -> bool,
) -> BeatmapEntry {
    let set_id = summary.num("BeatmapSetID", -1.0) as i64;
    let own_id = summary.get("SpinbackId");
    let created = is_created_id(own_id);
    let id = if created { own_id.to_string() } else { id };
    let song_id = if created {
        created_song_id(own_id)
    } else if set_id > 0 {
        set_id.to_string()
    } else {
        format!("h{}", &md5_hex(container.to_lowercase().as_bytes())[..12])
    };
    let title = summary.get("Title").to_string();
    let artist = summary.get("Artist").to_string();
    let or = |key: &str, fallback: &str| {
        let v = summary.get(key);
        if v.is_empty() {
            fallback.to_string()
        } else {
            v.to_string()
        }
    };
    BeatmapEntry {
        id,
        created,
        song_id,
        source,
        format_version: summary.format_version,
        title_unicode: or("TitleUnicode", &title),
        artist_unicode: or("ArtistUnicode", &artist),
        title,
        artist,
        creator: summary.get("Creator").to_string(),
        version: summary.get("Version").to_string(),
        beatmap_id: summary.num("BeatmapID", 0.0) as i64,
        beatmap_set_id: set_id,
        key_count: summary.num("CircleSize", 4.0).round().max(1.0) as u32,
        overall_difficulty: summary.num("OverallDifficulty", 5.0),
        hp_drain_rate: summary.num("HPDrainRate", 5.0),
        audio_filename: summary.get("AudioFilename").to_string(),
        preview_time: summary.num("PreviewTime", -1.0) as i64,
        background: summary.background.clone(),
        has_video: playable_video(summary).is_some_and(|v| has_file(&v)),
        bpm_min: summary.bpm_min,
        bpm_max: summary.bpm_max,
        bpm_main: summary.bpm_main,
        note_count: summary.note_count,
        hold_count: summary.hold_count,
        length_ms: summary.length_ms,
    }
}

// ------------------------------------------------------------------ reading files

fn read_osu_file(path: &Path, rec: &mut FileRecord) {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) => {
            rec.error = Some(msg("readFailed", &[&e]));
            return;
        }
    };
    let text = String::from_utf8_lossy(&bytes);
    let Some(summary) = summarize_osu(&text) else {
        rec.error = Some(msg("notOsu", &[]));
        return;
    };
    if summary.mode != MANIA_MODE {
        rec.non_mania += 1;
        return;
    }
    let p = path.to_string_lossy().into_owned();
    let container = path
        .parent()
        .map(|d| d.to_string_lossy().into_owned())
        .unwrap_or_default();
    rec.beatmaps.push(entry_from(
        &summary,
        md5_hex(&bytes),
        Source::Folder { osu_path: p },
        &container,
        // Windows ignores the case of file names.
        |name| path.parent().is_some_and(|d| d.join(name).is_file()),
    ));
}

fn read_osz(path: &Path, rec: &mut FileRecord) {
    let result = (|| -> Result<(), String> {
        let file = File::open(path).map_err(|e| msg("openFailed", &[&e]))?;
        let mut zip =
            zip::ZipArchive::new(BufReader::new(file)).map_err(|e| msg("invalidOsz", &[&e]))?;
        let osz = path.to_string_lossy().into_owned();
        let downloaded = downloaded_set_id(path);
        let names: HashSet<String> = zip
            .file_names()
            .map(|n| n.replace('\\', "/").to_lowercase())
            .collect();
        for i in 0..zip.len() {
            let mut f = zip
                .by_index(i)
                .map_err(|e| msg("unreadableEntry", &[&i, &e]))?;
            let name = f.name().to_string();
            if !name.to_lowercase().ends_with(".osu") || f.size() > MAX_OSU_BYTES {
                continue;
            }
            let mut bytes = Vec::with_capacity(f.size() as usize);
            if let Err(e) = f.read_to_end(&mut bytes) {
                rec.error = Some(format!("{name}: {e}"));
                continue;
            }
            let text = String::from_utf8_lossy(&bytes);
            let Some(summary) = summarize_osu(&text) else {
                continue;
            };
            if summary.mode != MANIA_MODE {
                rec.non_mania += 1;
                continue;
            }
            let mut entry = entry_from(
                &summary,
                md5_hex(&bytes),
                Source::Osz {
                    osz_path: osz.clone(),
                    entry: name,
                },
                &osz,
                |file| names.contains(file),
            );
            if let Some(id) = downloaded {
                entry.beatmap_set_id = id;
                entry.song_id = id.to_string();
            }
            rec.beatmaps.push(entry);
        }
        Ok(())
    })();
    if let Err(e) = result {
        rec.error = Some(e);
    }
}

/// osu!mania difficulties inside an archive; an error if it cannot be read.
pub fn count_mania(osz: &Path) -> Result<usize, String> {
    let mut rec = FileRecord::default();
    read_osz(osz, &mut rec);
    match rec.error {
        Some(e) => Err(e),
        None => Ok(rec.beatmaps.len()),
    }
}

// ------------------------------------------------------------------ scanning

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Osu,
    Osz,
}

struct Candidate {
    path: PathBuf,
    kind: Kind,
    mtime: u64,
    size: u64,
}

fn collect_candidates(root: &Path) -> Vec<Candidate> {
    WalkDir::new(root)
        .max_depth(MAX_SCAN_DEPTH)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| {
            let ext = e.path().extension()?.to_string_lossy().to_lowercase();
            let kind = match ext.as_str() {
                "osu" => Kind::Osu,
                "osz" => Kind::Osz,
                _ => return None,
            };
            let meta = e.metadata().ok()?;
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            Some(Candidate {
                path: e.into_path(),
                kind,
                mtime,
                size: meta.len(),
            })
        })
        .collect()
}

/// Scans `roots`, reusing `previous` records for unchanged files. `progress(done, total)`
/// is called from worker threads. Returns the new index and the deduplicated snapshot.
pub fn scan(
    roots: &[PathBuf],
    previous: &LibraryIndex,
    progress: &(dyn Fn(usize, usize) + Sync),
) -> (LibraryIndex, LibrarySnapshot) {
    let start = Instant::now();
    let mut stats = ScanStats::default();
    let mut candidates = Vec::new();
    for root in roots {
        let label = root.display().to_string();
        if root.is_dir() {
            stats.roots.push(label);
            candidates.extend(collect_candidates(root));
        } else {
            stats.missing_roots.push(label);
        }
    }
    stats.osu_files = candidates.iter().filter(|c| c.kind == Kind::Osu).count();
    stats.osz_files = candidates.len() - stats.osu_files;

    let total = candidates.len();
    let done = AtomicUsize::new(0);
    let records: Vec<(String, FileRecord, bool)> = candidates
        .par_iter()
        .map(|c| {
            let key = c.path.to_string_lossy().into_owned();
            let cached = previous
                .files
                .get(&key)
                .filter(|r| r.mtime == c.mtime && r.size == c.size);
            let (rec, from_cache) = match cached {
                Some(r) => (r.clone(), true),
                None => {
                    let mut r = FileRecord {
                        mtime: c.mtime,
                        size: c.size,
                        ..Default::default()
                    };
                    match c.kind {
                        Kind::Osu => read_osu_file(&c.path, &mut r),
                        Kind::Osz => read_osz(&c.path, &mut r),
                    }
                    (r, false)
                }
            };
            let n = done.fetch_add(1, Ordering::Relaxed) + 1;
            progress(n, total);
            (key, rec, from_cache)
        })
        .collect();

    let mut index = LibraryIndex {
        version: INDEX_VERSION,
        files: BTreeMap::new(),
    };
    for (key, rec, from_cache) in records {
        if from_cache {
            stats.from_cache += 1;
        } else {
            stats.parsed += 1;
        }
        stats.non_mania += rec.non_mania as usize;
        if let Some(e) = &rec.error {
            if stats.errors.len() < MAX_REPORTED_ERRORS {
                stats.errors.push(format!("{key}: {e}"));
            }
        }
        index.files.insert(key, rec);
    }
    let mut snapshot = snapshot_of(&index);
    stats.mania = snapshot.entries.len();
    stats.duplicates = snapshot.stats.duplicates;
    stats.elapsed_ms = start.elapsed().as_millis() as u64;
    snapshot.stats = stats;
    (index, snapshot)
}

/// Deduplicated, sorted list of the index entries (folder copies win over archives).
pub fn snapshot_of(index: &LibraryIndex) -> LibrarySnapshot {
    let mut by_id: HashMap<&str, &BeatmapEntry> = HashMap::new();
    let mut duplicates = 0;
    for rec in index.files.values() {
        for e in &rec.beatmaps {
            match by_id.get(e.id.as_str()) {
                None => {
                    by_id.insert(&e.id, e);
                }
                Some(existing) => {
                    duplicates += 1;
                    let prefer_new = matches!(e.source, Source::Folder { .. })
                        && matches!(existing.source, Source::Osz { .. });
                    if prefer_new {
                        by_id.insert(&e.id, e);
                    }
                }
            }
        }
    }
    let mut entries: Vec<BeatmapEntry> = by_id.into_values().cloned().collect();
    entries.sort_by(|a, b| {
        (
            a.artist.to_lowercase(),
            a.title.to_lowercase(),
            &a.version,
            &a.id,
        )
            .cmp(&(
                b.artist.to_lowercase(),
                b.title.to_lowercase(),
                &b.version,
                &b.id,
            ))
    });
    LibrarySnapshot {
        stats: ScanStats {
            mania: entries.len(),
            duplicates,
            ..Default::default()
        },
        entries,
    }
}

pub fn load_index(path: &Path) -> LibraryIndex {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str::<LibraryIndex>(&t).ok())
        .filter(|i| i.version == INDEX_VERSION)
        .unwrap_or_default()
}

pub fn find_entry<'a>(index: &'a LibraryIndex, id: &str) -> Option<&'a BeatmapEntry> {
    // Prefer the folder copy, as the snapshot does.
    let mut found: Option<&BeatmapEntry> = None;
    for e in index.files.values().flat_map(|r| &r.beatmaps) {
        if e.id == id {
            if matches!(e.source, Source::Folder { .. }) {
                return Some(e);
            }
            found.get_or_insert(e);
        }
    }
    found
}

// ------------------------------------------------------------------ opening maps

/// Text of a difficulty, read from its folder or directly from inside its archive.
pub fn read_osu_text(entry: &BeatmapEntry) -> Result<String, String> {
    let bytes = match &entry.source {
        Source::Folder { osu_path } => {
            std::fs::read(osu_path).map_err(|e| format!("{osu_path}: {e}"))?
        }
        Source::Osz { osz_path, entry } => {
            let file = File::open(osz_path).map_err(|e| format!("{osz_path}: {e}"))?;
            let mut zip = zip::ZipArchive::new(BufReader::new(file))
                .map_err(|e| format!("{osz_path}: {e}"))?;
            let mut f = zip
                .by_name(entry)
                .map_err(|e| format!("{osz_path} / {entry}: {e}"))?;
            let mut b = Vec::new();
            f.read_to_end(&mut b)
                .map_err(|e| format!("{osz_path} / {entry}: {e}"))?;
            b
        }
    };
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Largest map file (audio, image) read into memory without extracting.
const MAX_MAP_FILE_BYTES: u64 = 64 * 1024 * 1024;

/// A file name from a `.osu` (audio, background) is only accepted as a plain relative path
/// inside the map folder: no drive, root or `..` parts.
fn safe_relative(name: &str) -> Option<PathBuf> {
    let name = name.trim().replace('\\', "/");
    if name.is_empty() || name.contains(':') || name.starts_with('/') {
        return None;
    }
    let mut out = PathBuf::new();
    for part in name.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            p => out.push(p),
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

/// A file next to a difficulty (its audio or background), read from the folder or straight
/// from inside the archive (no extraction). Names are matched case-insensitively in archives,
/// as osu! does on Windows.
pub fn read_map_file(entry: &BeatmapEntry, name: &str) -> Result<Vec<u8>, String> {
    let rel = safe_relative(name).ok_or_else(|| msg("invalidFileName", &[&name]))?;
    match &entry.source {
        Source::Folder { osu_path } => {
            let dir = Path::new(osu_path)
                .parent()
                .ok_or_else(|| msg("noFolder", &[]))?;
            let path = dir.join(&rel);
            let len = std::fs::metadata(&path)
                .map_err(|e| format!("{}: {e}", path.display()))?
                .len();
            if len > MAX_MAP_FILE_BYTES {
                return Err(msg("fileTooBig", &[&path.display()]));
            }
            std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))
        }
        Source::Osz { osz_path, .. } => {
            let file = File::open(osz_path).map_err(|e| format!("{osz_path}: {e}"))?;
            let mut zip = zip::ZipArchive::new(BufReader::new(file))
                .map_err(|e| format!("{osz_path}: {e}"))?;
            let wanted = rel.to_string_lossy().replace('\\', "/").to_lowercase();
            let index = (0..zip.len())
                .find(|&i| {
                    zip.name_for_index(i)
                        .is_some_and(|n| n.replace('\\', "/").to_lowercase() == wanted)
                })
                .ok_or_else(|| msg("notFoundIn", &[&name, osz_path]))?;
            let mut f = zip
                .by_index(index)
                .map_err(|e| format!("{osz_path} / {name}: {e}"))?;
            if f.size() > MAX_MAP_FILE_BYTES {
                return Err(msg("fileTooBig", &[&format!("{osz_path} / {name}")]));
            }
            let mut b = Vec::with_capacity(f.size() as usize);
            f.read_to_end(&mut b)
                .map_err(|e| format!("{osz_path} / {name}: {e}"))?;
            Ok(b)
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedMap {
    /// Folder containing the `.osu`, its audio and images.
    pub folder: String,
    pub osu_path: String,
    /// True if the archive was extracted by this call.
    pub extracted: bool,
}

fn sanitize(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    s.trim().chars().take(60).collect()
}

/// Where an archive is extracted.
pub fn extracted_dir(osz: &Path, imported_dir: &Path) -> PathBuf {
    let stem = osz
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let hash = md5_hex(osz.to_string_lossy().to_lowercase().as_bytes());
    imported_dir.join(format!("{}-{}", sanitize(&stem), &hash[..8]))
}

/// Folder holding the playable files of `entry`. Archives are extracted (once) into
/// `imported_dir/<name>-<hash>/`; a marker with the archive size+mtime avoids re-extraction.
pub fn resolve_map(entry: &BeatmapEntry, imported_dir: &Path) -> Result<ResolvedMap, String> {
    match &entry.source {
        Source::Folder { osu_path } => {
            let folder = Path::new(osu_path)
                .parent()
                .ok_or_else(|| msg("noFolder", &[]))?
                .to_string_lossy()
                .into_owned();
            Ok(ResolvedMap {
                folder,
                osu_path: osu_path.clone(),
                extracted: false,
            })
        }
        Source::Osz {
            osz_path,
            entry: name,
        } => {
            let osz = Path::new(osz_path);
            let meta = std::fs::metadata(osz).map_err(|e| format!("{osz_path}: {e}"))?;
            let stamp = format!(
                "{}:{}",
                meta.len(),
                meta.modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis())
                    .unwrap_or(0)
            );
            let dir = extracted_dir(osz, imported_dir);
            let marker = dir.join(EXTRACTED_MARKER);
            let mut extracted = false;
            if std::fs::read_to_string(&marker).ok().as_deref() != Some(stamp.as_str()) {
                extract_osz(osz, &dir)?;
                std::fs::write(&marker, &stamp)
                    .map_err(|e| format!("{}: {e}", marker.display()))?;
                extracted = true;
            }
            let osu = dir.join(name);
            if !osu.starts_with(&dir) || !osu.is_file() {
                return Err(msg("notInExtracted", &[name]));
            }
            Ok(ResolvedMap {
                folder: dir.to_string_lossy().into_owned(),
                osu_path: osu.to_string_lossy().into_owned(),
                extracted,
            })
        }
    }
}

/// Extracts an archive into `dest` (replacing it). Entries with unsafe paths are skipped.
pub fn extract_osz(osz: &Path, dest: &Path) -> Result<(), String> {
    let tmp = dest.with_extension("partial");
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| format!("{}: {e}", tmp.display()))?;
    let file = File::open(osz).map_err(|e| format!("{}: {e}", osz.display()))?;
    let mut zip = zip::ZipArchive::new(BufReader::new(file))
        .map_err(|e| format!("{}: {e}", osz.display()))?;
    for i in 0..zip.len() {
        let mut f = zip
            .by_index(i)
            .map_err(|e| msg("unreadableEntry", &[&i, &e]))?;
        let Some(rel) = f.enclosed_name() else {
            continue; // path traversal attempt or absolute path
        };
        let out = tmp.join(rel);
        if f.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| format!("{}: {e}", out.display()))?;
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
        }
        let mut w = File::create(&out).map_err(|e| format!("{}: {e}", out.display()))?;
        std::io::copy(&mut f, &mut w).map_err(|e| format!("{}: {e}", out.display()))?;
    }
    let _ = std::fs::remove_dir_all(dest);
    std::fs::rename(&tmp, dest).map_err(|e| format!("{}: {e}", dest.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    const MANIA: &str = "\u{feff}osu file format v14\r\n\r\n[General]\r\nAudioFilename: audio.mp3\r\nPreviewTime: 3000\r\nMode: 3\r\n\r\n[Metadata]\r\nTitle:Song\r\nTitleUnicode:\r\nArtist:Band\r\nCreator:me\r\nVersion:4K Hard\r\nBeatmapID:11\r\nBeatmapSetID:22\r\n\r\n[Difficulty]\r\nCircleSize:4\r\nOverallDifficulty:8\r\n\r\n[Events]\r\n//bg\r\n0,0,\"bg.jpg\",0,0\r\n\r\n[TimingPoints]\r\n0,500,4,1,0,100,1,0\r\n1000,-50,4,1,0,100,0,1\r\n2000,250,4,1,0,100,1,0\r\n\r\n[HitObjects]\r\n64,192,0,1,0,0:0:0:0:\r\n192,192,500,128,0,1500:0:0:0:0:\r\nbroken line\r\n448,192,8000,1,0,0:0:0:0:\r\n";

    fn std_map() -> String {
        MANIA.replace("Mode: 3", "Mode: 0")
    }

    #[test]
    fn summarizes_header_bpm_and_objects() {
        let s = summarize_osu(MANIA).unwrap();
        assert_eq!(s.format_version, 14);
        assert_eq!(s.mode, 3);
        assert_eq!(s.get("Title"), "Song");
        assert_eq!(s.get("AudioFilename"), "audio.mp3");
        assert_eq!(s.background.as_deref(), Some("bg.jpg"));
        assert_eq!((s.bpm_min, s.bpm_max), (120.0, 240.0));
        assert_eq!(s.bpm_main, 240.0); // 2000..8000 at 240 BPM is the longest span
        assert_eq!((s.note_count, s.hold_count, s.length_ms), (3, 1, 8000));
        assert!(summarize_osu("not an osu file").is_none());
    }

    #[test]
    fn entry_fields_and_song_id_fallback() {
        let s = summarize_osu(MANIA).unwrap();
        let e = entry_from(
            &s,
            "abc".into(),
            Source::Folder {
                osu_path: "x".into(),
            },
            "C:/songs/1",
            |_| false,
        );
        assert_eq!(e.song_id, "22");
        assert_eq!(e.title_unicode, "Song"); // empty unicode → ASCII title
        assert_eq!(e.key_count, 4);
        let no_set = summarize_osu(&MANIA.replace("BeatmapSetID:22", "BeatmapSetID:-1")).unwrap();
        let e2 = entry_from(
            &no_set,
            "abc".into(),
            Source::Folder {
                osu_path: "x".into(),
            },
            "C:/songs/1",
            |_| false,
        );
        assert!(e2.song_id.starts_with('h'));
    }

    fn write_osz(path: &Path, files: &[(&str, &str)]) {
        let mut zip = zip::ZipWriter::new(File::create(path).unwrap());
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, body) in files {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn reads_map_files_from_folders_and_archives() {
        let tmp = tempfile::tempdir().unwrap();
        let set = tmp.path().join("set");
        std::fs::create_dir_all(set.join("sub")).unwrap();
        std::fs::write(set.join("a.osu"), MANIA).unwrap();
        std::fs::write(set.join("sub").join("bg.jpg"), "img").unwrap();
        std::fs::write(tmp.path().join("secret.txt"), "no").unwrap();
        let summary = summarize_osu(MANIA).unwrap();
        let folder = entry_from(
            &summary,
            "a".into(),
            Source::Folder {
                osu_path: set.join("a.osu").to_string_lossy().into_owned(),
            },
            "x",
            |_| false,
        );
        assert_eq!(read_map_file(&folder, "sub\\bg.jpg").unwrap(), b"img");
        assert!(read_map_file(&folder, "../secret.txt").is_err());
        assert!(read_map_file(&folder, "C:/Windows/win.ini").is_err());
        assert!(read_map_file(&folder, "").is_err());

        let osz = tmp.path().join("s.osz");
        write_osz(&osz, &[("a.osu", MANIA), ("Audio.MP3", "mp3")]);
        let archived = entry_from(
            &summary,
            "a".into(),
            Source::Osz {
                osz_path: osz.to_string_lossy().into_owned(),
                entry: "a.osu".into(),
            },
            "x",
            |_| false,
        );
        assert_eq!(read_map_file(&archived, "audio.mp3").unwrap(), b"mp3");
        assert!(read_map_file(&archived, "missing.ogg").is_err());
    }

    #[test]
    fn scans_folders_and_archives_with_cache_and_dedup() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("songs");
        let set = root.join("22 Band - Song");
        std::fs::create_dir_all(&set).unwrap();
        std::fs::write(set.join("a.osu"), MANIA).unwrap();
        std::fs::write(set.join("std.osu"), std_map()).unwrap();
        std::fs::write(set.join("readme.txt"), "x").unwrap();
        let other = MANIA
            .replace("Version:4K Hard", "Version:7K")
            .replace("CircleSize:4", "CircleSize:7");
        write_osz(
            &root.join("22.osz"),
            &[("a.osu", MANIA), ("b.osu", &other), ("audio.mp3", "mp3")],
        );
        std::fs::write(root.join("bad.osz"), "not a zip").unwrap();

        let progress_calls = AtomicUsize::new(0);
        let cb = |_: usize, _: usize| {
            progress_calls.fetch_add(1, Ordering::Relaxed);
        };
        let (index, snap) = scan(
            &[root.clone(), tmp.path().join("missing")],
            &LibraryIndex::default(),
            &cb,
        );
        assert_eq!(snap.stats.osu_files, 2);
        assert_eq!(snap.stats.osz_files, 2);
        assert_eq!(snap.stats.non_mania, 1);
        assert_eq!(snap.stats.duplicates, 1); // a.osu is both in the folder and the archive
        assert_eq!(snap.stats.errors.len(), 1); // bad.osz
        assert_eq!(snap.stats.missing_roots.len(), 1);
        assert_eq!(snap.entries.len(), 2);
        let hard = snap
            .entries
            .iter()
            .find(|e| e.version == "4K Hard")
            .unwrap();
        assert!(matches!(hard.source, Source::Folder { .. })); // folder copy wins
        assert_eq!(progress_calls.load(Ordering::Relaxed), 4);

        // Second scan: everything from cache.
        let (_, snap2) = scan(std::slice::from_ref(&root), &index, &|_, _| {});
        assert_eq!(snap2.stats.from_cache, 4);
        assert_eq!(snap2.stats.parsed, 0);
        assert_eq!(snap2.entries, snap.entries);

        // Index round-trips through JSON.
        let json = serde_json::to_string(&index).unwrap();
        let back: LibraryIndex = serde_json::from_str(&json).unwrap();
        assert_eq!(snapshot_of(&back).entries, snap.entries);
    }

    #[test]
    fn finds_playable_videos_that_exist() {
        let tmp = tempfile::tempdir().unwrap();
        let with = |line: &str| MANIA.replace("//bg\r\n", &format!("{line}\r\n"));
        let osu = with("Video,-450,\"Clip.MP4\"");
        write_osz(
            &tmp.path().join("a.osz"),
            &[("a.osu", &osu), ("clip.mp4", "v")],
        );
        let gone = with("Video,0,\"gone.mp4\"");
        write_osz(&tmp.path().join("b.osz"), &[("b.osu", &gone)]);
        let avi = with("1,0,\"old.avi\"");
        write_osz(
            &tmp.path().join("c.osz"),
            &[("c.osu", &avi), ("old.avi", "v")],
        );
        let dir = tmp.path().join("folder");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("d.osu"), with("Video,7,\"here.webm\"")).unwrap();
        std::fs::write(dir.join("here.webm"), "v").unwrap();
        let (_, snap) = scan(
            &[tmp.path().to_path_buf()],
            &LibraryIndex::default(),
            &|_, _| {},
        );
        assert_eq!(snap.entries.len(), 4);
        for e in &snap.entries {
            let expected = match &e.source {
                Source::Folder { .. } => true,
                Source::Osz { entry, .. } => entry == "a.osu",
            };
            assert_eq!(e.has_video, expected, "{:?}", e.source);
            assert_eq!(e.background.as_deref(), Some("bg.jpg"));
        }
    }

    #[test]
    fn reads_from_archive_and_extracts_on_demand() {
        let tmp = tempfile::tempdir().unwrap();
        let osz = tmp.path().join("33 Test.osz");
        write_osz(
            &osz,
            &[
                ("x.osu", MANIA),
                ("sub/audio.mp3", "mp3"),
                ("../evil.txt", "no"),
            ],
        );
        let mut rec = FileRecord::default();
        read_osz(&osz, &mut rec);
        let entry = rec.beatmaps[0].clone();
        assert_eq!(read_osu_text(&entry).unwrap(), MANIA);

        let imported = tmp.path().join("imported");
        let r1 = resolve_map(&entry, &imported).unwrap();
        assert!(r1.extracted);
        assert!(Path::new(&r1.osu_path).is_file());
        assert!(Path::new(&r1.folder).join("sub/audio.mp3").is_file());
        assert!(!tmp.path().join("evil.txt").exists());
        assert!(!imported.join("evil.txt").exists());
        let r2 = resolve_map(&entry, &imported).unwrap();
        assert!(!r2.extracted); // cached by the marker
        assert_eq!(r1.folder, r2.folder);
    }

    #[test]
    fn a_downloaded_set_takes_its_number_from_the_file_name() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Spinback").join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        let old = MANIA.replace("BeatmapSetID:22\r\n", "");
        write_osz(&dir.join("77.osz"), &[("a.osu", &old)]);
        write_osz(&tmp.path().join("78.osz"), &[("a.osu", &old)]);
        assert_eq!(count_mania(&dir.join("77.osz")), Ok(1));
        assert!(count_mania(&dir.join("gone.osz")).is_err());
        let (_, snap) = scan(&[dir], &LibraryIndex::default(), &|_, _| {});
        assert_eq!(snap.entries[0].song_id, "77");
        let mut rec = FileRecord::default();
        read_osz(&tmp.path().join("78.osz"), &mut rec);
        assert!(rec.beatmaps[0].song_id.starts_with('h'));
    }

    /// Manual benchmark on real folders (read-only, nothing written):
    /// `SPINBACK_SCAN_ROOTS="H:/a;H:/b" cargo test --release scan_real -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn scan_real_folders() {
        let roots: Vec<PathBuf> = std::env::var("SPINBACK_SCAN_ROOTS")
            .expect("set SPINBACK_SCAN_ROOTS")
            .split(';')
            .map(PathBuf::from)
            .collect();
        let (index, first) = scan(&roots, &LibraryIndex::default(), &|_, _| {});
        let s = &first.stats;
        println!(
            "first scan: {} ms, osu {}, osz {}, mania {}, non-mania {}, dup {}, errors {}",
            s.elapsed_ms,
            s.osu_files,
            s.osz_files,
            s.mania,
            s.non_mania,
            s.duplicates,
            s.errors.len()
        );
        for e in s.errors.iter().take(10) {
            println!("  ! {e}");
        }
        let json = serde_json::to_vec(&index).unwrap();
        let snap_json = serde_json::to_vec(&LibraryView::from(LibrarySnapshot {
            entries: first.entries.clone(),
            stats: first.stats.clone(),
        }))
        .unwrap();
        println!(
            "index json {} MB, snapshot json {} MB",
            json.len() / 1_000_000,
            snap_json.len() / 1_000_000
        );
        let (_, second) = scan(&roots, &index, &|_, _| {});
        println!(
            "cached scan: {} ms (from cache {}, parsed {})",
            second.stats.elapsed_ms, second.stats.from_cache, second.stats.parsed
        );
        let mut keys: BTreeMap<u32, usize> = BTreeMap::new();
        for e in &second.entries {
            *keys.entry(e.key_count).or_default() += 1;
        }
        println!("key counts: {keys:?}");
    }
}
