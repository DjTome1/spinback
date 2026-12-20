//! Keyboards told apart (two players with a keyboard each). The browser merges them all, so
//! the keys are read here with Raw Input: a thread with a message-only window receives them
//! from every keyboard, with the device they come from. It runs only while a game for two
//! asks for it, and key presses are forwarded only while Spinback is in the foreground.

use crate::text::msg;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::State;

/// One key event. JSON: `{ "tUs": 1, "keyboard": 0, "scan": 30, "extended": false, "down": true }`.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeyMessage {
    pub t_us: u64,
    /// Number given to the keyboard the first time it is seen (stable until the app closes).
    pub keyboard: u32,
    /// Set 1 scan code, without its E0 prefix (`extended`).
    pub scan: u16,
    pub extended: bool,
    pub down: bool,
}

/// Ids of the physical keyboards seen so far: the position is the number given to them.
type Known = Arc<Mutex<Vec<String>>>;

#[derive(Default)]
pub struct KeyboardState {
    known: Known,
    #[cfg(windows)]
    reader: Mutex<Option<raw::Reader>>,
}

#[cfg_attr(not(windows), allow(dead_code))]
fn number_of(known: &Mutex<Vec<String>>, id: &str) -> u32 {
    let mut list = known.lock().unwrap_or_else(|e| e.into_inner());
    let i = list.iter().position(|k| k == id).unwrap_or_else(|| {
        list.push(id.to_owned());
        list.len() - 1
    });
    i as u32
}

/// Starts reading the keyboards one by one (replacing a previous reader).
#[tauri::command]
pub fn keyboards_open(
    state: State<'_, KeyboardState>,
    on_key: Channel<KeyMessage>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let mut reader = state.reader.lock().unwrap_or_else(|e| e.into_inner());
        drop(reader.take());
        let started = raw::Reader::start(state.known.clone(), on_key);
        *reader = Some(started.map_err(|e| msg("keyboardsUnavailable", &[&e]))?);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (&state.known, on_key);
        Err(msg("keyboardsUnavailable", &[&"Windows"]))
    }
}

#[tauri::command]
pub fn keyboards_close(state: State<'_, KeyboardState>) {
    #[cfg(windows)]
    drop(
        state
            .reader
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take(),
    );
    #[cfg(not(windows))]
    let _ = state;
}

/// A device path (`\\?\HID#VID_…#instance#{class}`) as a device instance id (`HID\VID_…\instance`).
#[cfg_attr(not(windows), allow(dead_code))]
fn instance_id(path: &str) -> String {
    let p = path.trim_start_matches(r"\\?\").trim_start_matches(r"\??\");
    let p = p.rfind("#{").map_or(p, |i| &p[..i]);
    p.replace('#', r"\").to_uppercase()
}

/// A whole USB device, not one of its interfaces: a keyboard often shows up as several.
#[cfg_attr(not(windows), allow(dead_code))]
fn is_usb_device(id: &str) -> bool {
    id.starts_with(r"USB\VID_") && !id.contains("&MI_")
}

#[cfg(windows)]
mod raw {
    use super::{instance_id, is_usb_device, number_of, KeyMessage, Known};
    use crate::clock;
    use std::collections::HashMap;
    use std::mem::size_of;
    use std::ptr::{null, null_mut};
    use std::sync::mpsc;
    use std::thread::JoinHandle;
    use tauri::ipc::Channel;
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_Device_IDW, CM_Get_Parent, CM_Locate_DevNodeW, CM_LOCATE_DEVNODE_NORMAL, CR_SUCCESS,
    };
    use windows_sys::Win32::Foundation::{GetLastError, HANDLE, HWND};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThreadId};
    use windows_sys::Win32::UI::Input::{
        GetRawInputData, GetRawInputDeviceInfoW, RegisterRawInputDevices, HRAWINPUT, RAWINPUT,
        RAWINPUTDEVICE, RAWINPUTHEADER, RIDEV_INPUTSINK, RIDEV_REMOVE, RIDI_DEVICENAME, RID_INPUT,
        RIM_TYPEKEYBOARD,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, GetForegroundWindow, GetMessageW,
        GetWindowThreadProcessId, PostThreadMessageW, HWND_MESSAGE, MSG, RI_KEY_BREAK, RI_KEY_E0,
        RI_KEY_E1, WM_INPUT, WM_QUIT,
    };

    /// HID usage of a keyboard (Generic Desktop / Keyboard).
    const USAGE_PAGE: u16 = 0x01;
    const USAGE: u16 = 0x06;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn text(buf: &[u16]) -> String {
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..end])
    }

    pub struct Reader {
        thread_id: u32,
        join: Option<JoinHandle<()>>,
    }

    impl Reader {
        pub fn start(known: Known, channel: Channel<KeyMessage>) -> Result<Self, String> {
            let (tx, rx) = mpsc::channel();
            let join = std::thread::Builder::new()
                .name("keyboards".into())
                .spawn(move || match open() {
                    Ok(hwnd) => {
                        // SAFETY: plain call without arguments.
                        let _ = tx.send(Ok(unsafe { GetCurrentThreadId() }));
                        run(&known, &channel);
                        close(hwnd);
                    }
                    Err(e) => drop(tx.send(Err(e))),
                })
                .map_err(|e| e.to_string())?;
            let thread_id = rx.recv().map_err(|e| e.to_string())??;
            Ok(Self {
                thread_id,
                join: Some(join),
            })
        }
    }

    impl Drop for Reader {
        fn drop(&mut self) {
            // SAFETY: the thread has a message queue (its window was created before `start` returned).
            unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, 0, 0) };
            if let Some(j) = self.join.take() {
                let _ = j.join();
            }
        }
    }

    fn register(flags: u32, target: HWND) -> bool {
        let device = RAWINPUTDEVICE {
            usUsagePage: USAGE_PAGE,
            usUsage: USAGE,
            dwFlags: flags,
            hwndTarget: target,
        };
        // SAFETY: one valid element, with the size of the struct.
        unsafe { RegisterRawInputDevices(&device, 1, size_of::<RAWINPUTDEVICE>() as u32) != 0 }
    }

    /// A message-only window that receives the raw input of every keyboard. `INPUTSINK` because
    /// the focused window belongs to the WebView2 process, not to this one.
    fn open() -> Result<HWND, String> {
        let class = wide("STATIC");
        // SAFETY: a system class, no parent but the message-only one, strings alive during the call.
        let hwnd = unsafe {
            CreateWindowExW(
                0,
                class.as_ptr(),
                null(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                null_mut(),
                GetModuleHandleW(null()),
                null(),
            )
        };
        if hwnd.is_null() || !register(RIDEV_INPUTSINK, hwnd) {
            // SAFETY: reads the error of the failed call; the window may be null, which is refused.
            let code = unsafe {
                let code = GetLastError();
                DestroyWindow(hwnd);
                code
            };
            return Err(format!("Raw Input, {code}"));
        }
        Ok(hwnd)
    }

    fn close(hwnd: HWND) {
        register(RIDEV_REMOVE, null_mut());
        // SAFETY: created by this thread in `open`.
        unsafe { DestroyWindow(hwnd) };
    }

    fn run(known: &Known, channel: &Channel<KeyMessage>) {
        let mut numbers: HashMap<isize, u32> = HashMap::new();
        // SAFETY: an all-zero MSG is a valid one to be filled.
        let mut m: MSG = unsafe { std::mem::zeroed() };
        // SAFETY: `m` outlives the calls; 0 = WM_QUIT, -1 = error: both end the loop.
        while unsafe { GetMessageW(&mut m, null_mut(), 0, 0) } > 0 {
            if m.message != WM_INPUT {
                continue;
            }
            let t_us = clock::now_us();
            if let Some((device, scan, flags)) = read_key(m.lParam as HRAWINPUT) {
                let down = flags & RI_KEY_BREAK as u16 == 0;
                // E1 = Pause; 0x2A with E0 = fake shift around the arrows; 0xFF = overrun.
                let noise = flags & RI_KEY_E1 as u16 != 0 || scan == 0 || scan >= 0xFF;
                let extended = flags & RI_KEY_E0 as u16 != 0;
                let fake_shift = extended && (scan == 0x2A || scan == 0x36);
                // Releases always pass, so that no key stays down after leaving the window.
                if !noise && !fake_shift && (!down || in_foreground()) {
                    let keyboard = *numbers
                        .entry(device as isize)
                        .or_insert_with(|| number_of(known, &physical_id(device)));
                    let key = KeyMessage {
                        t_us,
                        keyboard,
                        scan,
                        extended,
                        down,
                    };
                    if channel.send(key).is_err() {
                        break; // webview gone
                    }
                }
            }
            // SAFETY: WM_INPUT has to reach DefWindowProc, which frees its data.
            unsafe { DefWindowProcW(m.hwnd, m.message, m.wParam, m.lParam) };
        }
    }

    /// Device, scan code and flags of a keyboard message.
    fn read_key(input: HRAWINPUT) -> Option<(HANDLE, u16, u16)> {
        // SAFETY: an all-zero RAWINPUT is a valid buffer; a keyboard event fits in it, and the
        // union is read as a keyboard only when the header says so.
        unsafe {
            let mut raw: RAWINPUT = std::mem::zeroed();
            let mut size = size_of::<RAWINPUT>() as u32;
            let read = GetRawInputData(
                input,
                RID_INPUT,
                (&raw mut raw).cast(),
                &mut size,
                size_of::<RAWINPUTHEADER>() as u32,
            );
            if read == u32::MAX || read == 0 || raw.header.dwType != RIM_TYPEKEYBOARD {
                return None;
            }
            let k = raw.data.keyboard;
            Some((raw.header.hDevice, k.MakeCode, k.Flags))
        }
    }

    fn in_foreground() -> bool {
        // SAFETY: plain queries; a null window gives process 0.
        unsafe {
            let mut pid = 0;
            GetWindowThreadProcessId(GetForegroundWindow(), &mut pid);
            pid == GetCurrentProcessId()
        }
    }

    fn device_path(device: HANDLE) -> String {
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        // SAFETY: the length given is the one of the buffer, in characters.
        let n = unsafe {
            GetRawInputDeviceInfoW(device, RIDI_DEVICENAME, buf.as_mut_ptr().cast(), &mut len)
        };
        if n == u32::MAX {
            return String::new();
        }
        text(&buf)
    }

    /// The USB device a keyboard belongs to: many keyboards are several devices in one (the
    /// keys beyond the sixth held come from another one). Anything else is its own id.
    fn physical_id(device: HANDLE) -> String {
        let own = instance_id(&device_path(device));
        if own.is_empty() {
            return format!("#{}", device as isize);
        }
        let wide_id = wide(&own);
        let mut node = 0u32;
        // SAFETY: valid pointers and buffer lengths throughout; every result is checked.
        unsafe {
            if CM_Locate_DevNodeW(&mut node, wide_id.as_ptr(), CM_LOCATE_DEVNODE_NORMAL)
                != CR_SUCCESS
            {
                return own;
            }
            loop {
                let mut parent = 0u32;
                if CM_Get_Parent(&mut parent, node, 0) != CR_SUCCESS {
                    return own;
                }
                let mut buf = [0u16; 256];
                if CM_Get_Device_IDW(parent, buf.as_mut_ptr(), buf.len() as u32, 0) != CR_SUCCESS {
                    return own;
                }
                let id = text(&buf).to_uppercase();
                if is_usb_device(&id) {
                    return id;
                }
                node = parent;
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows_sys::Win32::UI::Input::{GetRawInputDeviceList, RAWINPUTDEVICELIST};

        /// The keyboards of this PC, by physical device (run by hand: `-- --ignored`).
        #[test]
        #[ignore]
        fn list_keyboards() {
            let item = size_of::<RAWINPUTDEVICELIST>() as u32;
            let mut n = 0;
            // SAFETY: first call asks for the count, the second fills that many elements.
            let list = unsafe {
                GetRawInputDeviceList(null_mut(), &mut n, item);
                let mut v = vec![std::mem::zeroed::<RAWINPUTDEVICELIST>(); n as usize];
                let got = GetRawInputDeviceList(v.as_mut_ptr(), &mut n, item);
                v.truncate(got as usize);
                v
            };
            let mut ids: Vec<String> = list
                .iter()
                .filter(|d| d.dwType == RIM_TYPEKEYBOARD)
                .map(|d| physical_id(d.hDevice))
                .collect();
            let devices = ids.len();
            ids.sort();
            ids.dedup();
            println!("{devices} keyboard devices, {} physical:", ids.len());
            for id in ids {
                println!("  {id}");
            }
        }

        #[test]
        fn the_reader_starts_and_stops() {
            let channel = Channel::new(|_| Ok(()));
            let r = Reader::start(Known::default(), channel).expect("raw input");
            drop(r);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keyboards_keep_their_number() {
        let known = Known::default();
        assert_eq!(number_of(&known, "a"), 0);
        assert_eq!(number_of(&known, "b"), 1);
        assert_eq!(number_of(&known, "a"), 0);
    }

    #[test]
    fn paths_become_instance_ids() {
        let path = r"\\?\HID#VID_046D&PID_C33F&MI_01&Col01#8&1a2b&0&0000#{884b96c3-56ef-11d1-bc8c-00a0c91405dd}";
        assert_eq!(
            instance_id(path),
            r"HID\VID_046D&PID_C33F&MI_01&COL01\8&1A2B&0&0000"
        );
        assert!(is_usb_device(r"USB\VID_046D&PID_C33F\123"));
        assert!(!is_usb_device(r"USB\VID_046D&PID_C33F&MI_01\7&1&0&0001"));
        assert!(!is_usb_device(r"HID\VID_046D&PID_C33F\7&1"));
    }

    #[test]
    fn message_json_shape() {
        let m = KeyMessage {
            t_us: 5,
            keyboard: 1,
            scan: 30,
            extended: false,
            down: true,
        };
        assert_eq!(
            serde_json::to_string(&m).unwrap(),
            r#"{"tUs":5,"keyboard":1,"scan":30,"extended":false,"down":true}"#
        );
    }
}
