//! Maps downloaded from the public osu! mirrors: `%APPDATA%/Spinback/downloads/<set id>.osz`.
//! The library scans this folder like the ones of the user, which stay read-only. Searches are
//! made by the interface; this side only fetches a set by its number, from the fixed addresses
//! below, trying the next mirror when one fails.

use crate::text::msg;
use crate::{library, paths};
use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

pub const FOLDER: &str = "downloads";
const MAX_BYTES: u64 = 1024 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// A mirror may have to fetch the set from osu! before it answers.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(45);
/// No data for this long: the next mirror is tried.
const STALL_TIMEOUT: Duration = Duration::from_secs(30);
const CANCEL_CHECK: Duration = Duration::from_millis(200);
const PROGRESS_EVERY: Duration = Duration::from_millis(120);
const CHUNK: usize = 64 * 1024;
const COVER_TIMEOUT: Duration = Duration::from_secs(20);
const COVER_MAX_BYTES: u64 = 4 * 1024 * 1024;
/// catboy.best wants the name of the application.
const USER_AGENT: &str = concat!("Spinback/", env!("CARGO_PKG_VERSION"));

struct Address {
    name: &'static str,
    url: String,
}

fn addresses(id: u32, video: bool) -> [Address; 2] {
    let no_video = if video { "" } else { "?noVideo=true" };
    let n = if video { "" } else { "n" };
    [
        Address {
            name: "osu.direct",
            url: format!("https://osu.direct/api/d/{id}{no_video}"),
        },
        Address {
            name: "catboy.best",
            url: format!("https://catboy.best/d/{id}{n}"),
        },
    ]
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub received: u64,
    /// 0 when the mirror does not tell.
    pub total: u64,
}

#[derive(Debug, PartialEq)]
enum Failure {
    Cancelled,
    /// This mirror failed: another one may work.
    Mirror(String),
    /// Trying elsewhere would not help (disk full, no permission…).
    Fatal(String),
}

fn agent(https_only: bool) -> ureq::Agent {
    ureq::Agent::config_builder()
        .https_only(https_only)
        .http_status_as_error(false)
        .timeout_connect(Some(CONNECT_TIMEOUT))
        .timeout_recv_response(Some(ANSWER_TIMEOUT))
        .user_agent(USER_AGENT)
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .provider(ureq::tls::TlsProvider::NativeTls)
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .new_agent()
}

/// Copies a body to `part`. It is read on its own thread, so that a connection that hangs can be
/// cancelled, or given up after `stall`.
fn save_body(
    mut body: impl Read + Send + 'static,
    total: u64,
    part: &Path,
    cancel: &AtomicBool,
    stall: Duration,
    progress: &dyn Fn(DownloadProgress),
) -> Result<(), Failure> {
    let disk = |e: std::io::Error| Failure::Fatal(msg("cannotWrite", &[&part.display(), &e]));
    let mut file = File::create(part).map_err(disk)?;
    let (tx, rx) = sync_channel::<std::io::Result<Vec<u8>>>(16);
    std::thread::spawn(move || loop {
        let mut buf = vec![0; CHUNK];
        let read = body.read(&mut buf).map(|n| {
            buf.truncate(n);
            buf
        });
        let last = !matches!(&read, Ok(b) if !b.is_empty());
        if tx.send(read).is_err() || last {
            return;
        }
    });
    let mut received = 0;
    let mut last_data = Instant::now();
    let mut last_report = Instant::now();
    progress(DownloadProgress { received, total });
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(Failure::Cancelled);
        }
        match rx.recv_timeout(CANCEL_CHECK.min(stall)) {
            Ok(Ok(chunk)) if chunk.is_empty() => break,
            Ok(Ok(chunk)) => {
                received += chunk.len() as u64;
                if received > MAX_BYTES {
                    return Err(Failure::Fatal(msg("fileTooBig", &[&part.display()])));
                }
                file.write_all(&chunk).map_err(disk)?;
                last_data = Instant::now();
                if last_report.elapsed() >= PROGRESS_EVERY {
                    last_report = last_data;
                    progress(DownloadProgress { received, total });
                }
            }
            Ok(Err(e)) => return Err(Failure::Mirror(e.to_string())),
            Err(RecvTimeoutError::Timeout) if last_data.elapsed() < stall => {}
            Err(_) => return Err(Failure::Mirror(msg("mirrorStalled", &[]))),
        }
    }
    if total > 0 && received != total {
        return Err(Failure::Mirror(msg("mirrorStalled", &[])));
    }
    progress(DownloadProgress { received, total });
    file.flush().map_err(disk)
}

fn fetch_one(
    agent: &ureq::Agent,
    url: &str,
    part: &Path,
    cancel: &AtomicBool,
    progress: &dyn Fn(DownloadProgress),
) -> Result<(), Failure> {
    let answer = agent
        .get(url)
        .call()
        .map_err(|e| Failure::Mirror(e.to_string()))?;
    match answer.status().as_u16() {
        200 => {}
        404 => return Err(Failure::Mirror(msg("mirrorNotThere", &[]))),
        429 | 503 => return Err(Failure::Mirror(msg("mirrorBusy", &[]))),
        code => return Err(Failure::Mirror(msg("mirrorStatus", &[&code]))),
    }
    let total = answer
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .unwrap_or(0);
    let body = answer.into_body().into_reader();
    save_body(body, total, part, cancel, STALL_TIMEOUT, progress)?;
    // An error page or a broken archive must not reach the library.
    match library::count_mania(part) {
        Ok(0) => Err(Failure::Mirror(msg("noManiaInSet", &[]))),
        Ok(_) => Ok(()),
        Err(e) => Err(Failure::Mirror(e)),
    }
}

/// Downloads a set to `<dir>/<id>.osz`; nothing is left behind when it fails.
fn fetch(
    agent: &ureq::Agent,
    addresses: &[Address],
    dir: &Path,
    id: u32,
    cancel: &AtomicBool,
    progress: &dyn Fn(DownloadProgress),
) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| msg("cannotCreate", &[&dir.display(), &e]))?;
    let part = dir.join(format!("{id}.part"));
    let mut errors = Vec::new();
    let mut result = None;
    for a in addresses {
        if cancel.load(Ordering::Relaxed) {
            result = Some(Err(msg("downloadCancelled", &[])));
            break;
        }
        match fetch_one(agent, &a.url, &part, cancel, progress) {
            Ok(()) => {
                let target = osz_path(dir, id);
                result = Some(
                    std::fs::rename(&part, &target)
                        .map_err(|e| msg("cannotWrite", &[&target.display(), &e])),
                );
                break;
            }
            Err(Failure::Cancelled) => {
                result = Some(Err(msg("downloadCancelled", &[])));
                break;
            }
            Err(Failure::Fatal(e)) => {
                result = Some(Err(e));
                break;
            }
            Err(Failure::Mirror(e)) => errors.push(format!("{}: {e}", a.name)),
        }
    }
    let _ = std::fs::remove_file(&part);
    result.unwrap_or_else(|| Err(msg("downloadFailed", &[&errors.join("; ")])))
}

fn osz_path(dir: &Path, id: u32) -> PathBuf {
    dir.join(format!("{id}.osz"))
}

/// The set number of `…/Spinback/downloads/<id>.osz`, `None` for any other file. Old maps do not
/// carry it inside.
pub fn downloaded_set_id(osz: &Path) -> Option<i64> {
    let dir = osz.parent()?;
    if dir.file_name()? != FOLDER || dir.parent()?.file_name()? != "Spinback" {
        return None;
    }
    let id: u32 = osz.file_stem()?.to_str()?.parse().ok()?;
    Some(i64::from(id))
}

// ------------------------------------------------------------------ commands

/// Downloads in progress, with their cancel flag.
#[derive(Default)]
pub struct MirrorState(Mutex<HashMap<u32, Arc<AtomicBool>>>);

#[tauri::command]
pub async fn mirror_download(
    app: AppHandle,
    state: State<'_, MirrorState>,
    id: u32,
    video: bool,
    on_progress: Channel<DownloadProgress>,
) -> Result<(), String> {
    let dir = paths::spinback_dir(&app)?.join(FOLDER);
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.0.lock().map_err(|_| "mirror state poisoned")?;
        if active.contains_key(&id) {
            return Err(msg("alreadyDownloading", &[]));
        }
        active.insert(id, cancel.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        fetch(
            &agent(true),
            &addresses(id, video),
            &dir,
            id,
            &cancel,
            &|p| {
                let _ = on_progress.send(p);
            },
        )
    })
    .await
    .map_err(|e| e.to_string());
    if let Ok(mut active) = state.0.lock() {
        active.remove(&id);
    }
    result?
}

/// The picture of a set from the site of osu!, which the interface can show by itself but not
/// draw on a canvas (the panel in the headset).
fn cover(agent: &ureq::Agent, url: &str) -> Result<Vec<u8>, String> {
    let answer = agent
        .get(url)
        .config()
        .timeout_global(Some(COVER_TIMEOUT))
        .build()
        .call()
        .map_err(|e| e.to_string())?;
    match answer.status().as_u16() {
        200 => {}
        code => return Err(msg("mirrorStatus", &[&code])),
    }
    answer
        .into_body()
        .into_with_config()
        .limit(COVER_MAX_BYTES)
        .read_to_vec()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn mirror_cover(id: u32) -> Result<tauri::ipc::Response, String> {
    let url = format!("https://assets.ppy.sh/beatmaps/{id}/covers/card@2x.jpg");
    let bytes = tauri::async_runtime::spawn_blocking(move || cover(&agent(true), &url))
        .await
        .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn mirror_cancel(state: State<'_, MirrorState>, id: u32) {
    if let Some(flag) = state.0.lock().ok().and_then(|a| a.get(&id).cloned()) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct DownloadedSet {
    pub id: u32,
    pub bytes: u64,
}

fn list(dir: &Path) -> Vec<DownloadedSet> {
    let Ok(files) = std::fs::read_dir(dir) else {
        return Vec::new(); // nothing downloaded yet
    };
    let mut out: Vec<DownloadedSet> = files
        .filter_map(|f| {
            let path = f.ok()?.path();
            if path.extension()? != "osz" {
                return None;
            }
            Some(DownloadedSet {
                id: path.file_stem()?.to_str()?.parse().ok()?,
                bytes: std::fs::metadata(&path).ok()?.len(),
            })
        })
        .collect();
    out.sort_by_key(|s| s.id);
    out
}

/// The sets downloaded by the app, with their size.
#[tauri::command]
pub fn mirror_list(app: AppHandle) -> Result<Vec<DownloadedSet>, String> {
    Ok(list(&paths::spinback_dir(&app)?.join(FOLDER)))
}

/// Deletes a downloaded set and its extracted copy. Records and edited charts stay: they are
/// found again if the set comes back.
#[tauri::command]
pub fn mirror_delete(app: AppHandle, id: u32) -> Result<(), String> {
    let root = paths::spinback_dir(&app)?;
    let osz = osz_path(&root.join(FOLDER), id);
    match std::fs::remove_file(&osz) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(msg("cannotDelete", &[&osz.display(), &e]));
        }
        _ => {}
    }
    let _ = std::fs::remove_dir_all(library::extracted_dir(&osz, &root.join("imported")));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Cursor};
    use std::net::TcpListener;

    fn osz(files: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, body) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    const OSU: &str = "osu file format v14\n[General]\nMode: 3\n[Metadata]\nTitle:T\n";

    /// Answers one request per item of `answers` (status, body), in order.
    fn serve(answers: Vec<(u16, Vec<u8>)>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for (status, body) in answers {
                let (mut s, _) = listener.accept().unwrap();
                let mut lines = BufReader::new(s.try_clone().unwrap()).lines();
                while lines.next().is_some_and(|l| !l.unwrap().is_empty()) {}
                let head = format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                s.write_all(head.as_bytes()).unwrap();
                s.write_all(&body).unwrap();
            }
        });
        base
    }

    fn run(dir: &Path, answers: Vec<(u16, Vec<u8>)>) -> (Result<(), String>, u64) {
        let names = ["one", "two"];
        let base = serve(answers);
        let list = names.map(|name| Address {
            name,
            url: format!("{base}/{name}"),
        });
        let got = Mutex::new(0);
        let progress = |p: DownloadProgress| *got.lock().unwrap() = p.received;
        let r = fetch(
            &agent(false),
            &list,
            dir,
            7,
            &AtomicBool::new(false),
            &progress,
        );
        let n = *got.lock().unwrap();
        (r, n)
    }

    #[test]
    fn goes_on_to_the_next_mirror_and_leaves_no_rubbish() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join(FOLDER);
        let good = osz(&[("a.osu", OSU)]);
        let (r, n) = run(&dir, vec![(404, vec![]), (200, good.clone())]);
        assert_eq!(r, Ok(()));
        assert_eq!(n, good.len() as u64);
        assert_eq!(std::fs::read(dir.join("7.osz")).unwrap(), good);
        assert_eq!(
            list(&dir),
            [DownloadedSet {
                id: 7,
                bytes: good.len() as u64
            }]
        );
        std::fs::remove_file(dir.join("7.osz")).unwrap();

        let other_mode = osz(&[("a.osu", &OSU.replace("Mode: 3", "Mode: 0"))]);
        for bad in [b"<html>".to_vec(), other_mode] {
            let (r, _) = run(&dir, vec![(200, bad), (429, vec![])]);
            let e = r.unwrap_err();
            assert!(e.contains("one: ") && e.contains("two: "), "{e}");
            assert!(e.contains("mirrorBusy"), "{e}");
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        }
    }

    /// Gives a few bytes, then hangs.
    struct Hanging(bool);
    impl Read for Hanging {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.0 {
                std::thread::sleep(Duration::from_secs(5));
            }
            self.0 = true;
            buf[0] = 1;
            Ok(1)
        }
    }

    #[test]
    fn a_hanging_download_is_given_up_or_cancelled() {
        let tmp = tempfile::tempdir().unwrap();
        let part = tmp.path().join("1.part");
        let go = |cancel: bool, stall: u64| {
            let flag = AtomicBool::new(false);
            save_body(
                Hanging(false),
                100,
                &part,
                &flag,
                Duration::from_millis(stall),
                &|_| flag.store(cancel, Ordering::Relaxed),
            )
        };
        assert_eq!(
            go(false, 150),
            Err(Failure::Mirror(msg("mirrorStalled", &[])))
        );
        assert_eq!(go(true, 60_000), Err(Failure::Cancelled));
    }

    #[test]
    fn covers_are_read_whole_or_not_at_all() {
        let url = serve(vec![(200, vec![7; 5000]), (404, vec![])]);
        assert_eq!(cover(&agent(false), &url).unwrap(), vec![7; 5000]);
        assert!(cover(&agent(false), &url).is_err());
        let big = serve(vec![(200, vec![0; COVER_MAX_BYTES as usize + 1])]);
        assert!(cover(&agent(false), &big).is_err());
    }

    #[test]
    fn a_short_answer_is_not_a_map() {
        let tmp = tempfile::tempdir().unwrap();
        let r = save_body(
            Cursor::new(vec![0; 10]),
            20,
            &tmp.path().join("1.part"),
            &AtomicBool::new(false),
            STALL_TIMEOUT,
            &|_| {},
        );
        assert!(matches!(r, Err(Failure::Mirror(_))));
    }

    #[test]
    fn set_number_only_from_the_folder_of_the_app() {
        let id = |p: &str| downloaded_set_id(Path::new(p));
        assert_eq!(id("C:/a/Spinback/downloads/123.osz"), Some(123));
        assert_eq!(id("C:/a/downloads/123.osz"), None);
        assert_eq!(id("C:/a/Spinback/downloads/x.osz"), None);
        assert!(addresses(5, true)
            .iter()
            .all(|a| a.url.starts_with("https://") && a.url.ends_with("/5")));
    }

    /// Manual check against the real mirrors: one small set from each of them.
    #[test]
    #[ignore]
    fn downloads_from_the_real_mirrors() {
        for a in addresses(1_824_189, false) {
            let tmp = tempfile::tempdir().unwrap();
            let t = Instant::now();
            let (name, flag) = (a.name, AtomicBool::new(false));
            let result = fetch(&agent(true), &[a], tmp.path(), 1, &flag, &|_| {});
            println!(
                "{name}: {result:?} {:?} in {:?}",
                list(tmp.path()),
                t.elapsed()
            );
        }
    }
}
