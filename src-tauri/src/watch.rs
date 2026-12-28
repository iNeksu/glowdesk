//! Notices when the computer is locked and when programs open and close.

use serde::Serialize;
use std::{
    collections::HashSet,
    path::Path,
    sync::mpsc::{self, RecvTimeoutError, Sender},
    thread,
    time::Duration,
};
use windows::{
    core::{BOOL, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM},
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            RemoteDesktop::{
                WTSFreeMemory, WTSQuerySessionInformationW, WTSSessionInfoEx, WTSINFOEXW,
                WTS_CURRENT_SESSION, WTS_SESSIONSTATE_LOCK,
            },
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::WindowsAndMessaging::{
            EnumWindows, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible,
        },
    },
};

const EVERY: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Seen {
    /// `lock`, `unlock`, `open` or `close`, like the rules in rules.ts.
    pub when: &'static str,
    /// The file name of the program in lowercase, or empty.
    pub app: String,
}

#[derive(Clone, Default)]
struct Now {
    locked: bool,
    open: HashSet<String>,
}

/// What changed between two looks.
fn changes(before: &Now, now: &Now) -> Vec<Seen> {
    let seen = |when, app: &str| Seen {
        when,
        app: app.into(),
    };
    let mut list = Vec::new();
    if before.locked != now.locked {
        list.push(seen(if now.locked { "lock" } else { "unlock" }, ""));
    }
    list.extend(
        before
            .open
            .difference(&now.open)
            .map(|app| seen("close", app)),
    );
    list.extend(
        now.open
            .difference(&before.open)
            .map(|app| seen("open", app)),
    );
    list
}

/// Watches until the sender is dropped. `apps` are file names in lowercase.
pub fn start(apps: Vec<String>, on_seen: impl Fn(Seen) + Send + 'static) -> Sender<()> {
    let (alive, stopped) = mpsc::channel();
    thread::spawn(move || {
        let look = |before: &Now| Now {
            locked: locked().unwrap_or(before.locked),
            open: if apps.is_empty() {
                HashSet::new()
            } else {
                running()
                    .into_iter()
                    .filter(|app| apps.contains(app))
                    .collect()
            },
        };
        // What is open already did not just open.
        let mut before = look(&Now::default());
        while stopped.recv_timeout(EVERY) == Err(RecvTimeoutError::Timeout) {
            let now = look(&before);
            changes(&before, &now).into_iter().for_each(&on_seen);
            before = now;
        }
    });
    alive
}

fn locked() -> Option<bool> {
    unsafe {
        let (mut data, mut size) = (PWSTR::null(), 0);
        let session = WTS_CURRENT_SESSION;
        WTSQuerySessionInformationW(None, session, WTSSessionInfoEx, &mut data, &mut size).ok()?;
        let known = size as usize >= size_of::<WTSINFOEXW>();
        let flags = known.then(|| {
            let info = &*data.0.cast::<WTSINFOEXW>();
            info.Data.WTSInfoExLevel1.SessionFlags as u32
        });
        WTSFreeMemory(data.0.cast());
        flags.map(|flags| flags == WTS_SESSIONSTATE_LOCK)
    }
}

/// The file names of all programs, in lowercase.
fn running() -> HashSet<String> {
    let mut found = HashSet::new();
    unsafe {
        let Ok(list) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return found;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut more = Process32FirstW(list, &mut entry).is_ok();
        while more {
            let name = String::from_utf16_lossy(&entry.szExeFile);
            found.insert(name.split('\0').next().unwrap_or_default().to_lowercase());
            more = Process32NextW(list, &mut entry).is_ok();
        }
        let _ = CloseHandle(list);
    }
    found
}

/// Programs with a window, by file name.
pub fn apps() -> Vec<String> {
    unsafe extern "system" fn add(window: HWND, found: LPARAM) -> BOOL {
        let found = unsafe { &mut *(found.0 as *mut HashSet<u32>) };
        let mut process = 0;
        unsafe {
            if IsWindowVisible(window).as_bool() && GetWindowTextLengthW(window) > 0 {
                GetWindowThreadProcessId(window, Some(&mut process));
                found.insert(process);
            }
        }
        true.into()
    }
    let mut processes = HashSet::new();
    let list = LPARAM(&raw mut processes as isize);
    let _ = unsafe { EnumWindows(Some(add), list) };
    processes.remove(&std::process::id());
    let mut names: Vec<_> = processes.into_iter().filter_map(file_name).collect();
    names.sort_by_key(|name| name.to_lowercase());
    names.dedup();
    names
}

fn file_name(process: u32) -> Option<String> {
    let mut path = [0u16; 1024];
    let mut length = path.len() as u32;
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process).ok()?;
        let name = PWSTR(path.as_mut_ptr());
        let result = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, name, &mut length);
        let _ = CloseHandle(handle);
        result.ok()?;
    }
    let path = String::from_utf16_lossy(&path[..length as usize]);
    Some(Path::new(&path).file_name()?.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_what_changed() {
        let now = |locked, open: &[&str]| Now {
            locked,
            open: open.iter().map(|app| app.to_string()).collect(),
        };
        let told = |before: &Now, now: &Now| -> Vec<_> {
            let list = changes(before, now);
            list.into_iter().map(|seen| (seen.when, seen.app)).collect()
        };
        assert!(told(&now(false, &["a.exe"]), &now(false, &["a.exe"])).is_empty());
        assert_eq!(
            told(&now(false, &[]), &now(true, &[])),
            [("lock", "".into())]
        );
        assert_eq!(
            told(&now(true, &["a.exe"]), &now(false, &["b.exe"])),
            [
                ("unlock", "".into()),
                ("close", "a.exe".into()),
                ("open", "b.exe".into())
            ]
        );
    }

    #[test]
    fn sees_this_computer() {
        assert!(running().contains("explorer.exe") || !running().is_empty());
        assert_eq!(running().iter().any(|name| name.contains('\0')), false);
    }

    #[test]
    #[ignore]
    fn prints_what_it_sees() {
        println!("locked {:?}, apps {:?}", locked(), apps());
    }
}
