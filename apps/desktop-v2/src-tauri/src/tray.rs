//! Keep a native restore and quit path even if the WebView fails to load.
use super::{follow, Host};
use std::{mem::size_of, ptr, sync::atomic::Ordering::Relaxed};
use tauri::{AppHandle, Manager, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
    System::RemoteDesktop::{
        WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
    },
    UI::{
        Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_WIN},
        Shell::*,
        WindowsAndMessaging::*,
    },
};

pub(super) const CALLBACK: u32 = WM_APP + 81;
const HOTKEY_ID: i32 = 0x4151;

pub fn watch_move(window: &WebviewWindow) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
    let state = Box::into_raw(Box::new(window.clone()));
    // SAFETY: created on the pet's UI thread, released at WM_NCDESTROY.
    unsafe {
        if SetWindowSubclass(hwnd, Some(moved), 2, state as usize) == 0 {
            drop(Box::from_raw(state));
            return Err("move callback failed".into());
        }
    }
    Ok(())
}

unsafe extern "system" fn moved(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    id: usize,
    state: usize,
) -> LRESULT {
    let ptr = state as *mut WebviewWindow;
    if msg == WM_NCDESTROY {
        super::room::detach(hwnd);
        RemoveWindowSubclass(hwnd, Some(moved), id);
        drop(Box::from_raw(ptr));
    } else if msg == WM_ENTERSIZEMOVE || msg == WM_EXITSIZEMOVE {
        super::room::end_walk(hwnd, None);
        let pet = &*ptr;
        if let Ok(id) = super::id_of(pet.label(), "pet") {
            pet.state::<Host>()
                .strides
                .drag(id, msg == WM_ENTERSIZEMOVE);
            if msg == WM_EXITSIZEMOVE {
                let _ = pet.eval("window.dispatchEvent(new CustomEvent('aqua:drop'))");
            }
        }
    }
    let result = DefSubclassProc(hwnd, msg, w, l);
    if msg == WM_WINDOWPOSCHANGED {
        super::room::follow(hwnd);
    }
    result
}

fn icon(hwnd: HWND, name: &str) -> NOTIFYICONDATAW {
    let mut data = NOTIFYICONDATAW {
        cbSize: size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: hwnd,
        uID: 1,
        uFlags: NIF_ICON | NIF_TIP | NIF_MESSAGE,
        uCallbackMessage: CALLBACK,
        ..Default::default()
    };
    unsafe {
        data.hIcon = SendMessageW(hwnd, WM_GETICON, ICON_SMALL as usize, 0) as HICON;
        if data.hIcon.is_null() {
            data.hIcon = LoadIconW(ptr::null_mut(), IDI_APPLICATION);
        }
    }
    // Leave room for the hint and a NUL even for supplementary characters.
    let short: String = name.chars().take(54).collect();
    let tip = format!("{short} · 单击恢复，右键菜单");
    for (dest, src) in data.szTip.iter_mut().zip(tip.encode_utf16()) {
        *dest = src;
    }
    data
}

pub fn install(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
    let state = Box::into_raw(Box::new(app.clone()));
    unsafe {
        if SetWindowSubclass(hwnd, Some(callback), 1, state as usize) == 0 {
            drop(Box::from_raw(state));
            return Err("tray callback failed".into());
        }
        // The probe sends our own callback and needs no Explorer tray.
        if !app.state::<Host>().verify {
            if Shell_NotifyIconW(NIM_ADD, &icon(hwnd, app.state::<Host>().character_name())) == 0 {
                RemoveWindowSubclass(hwnd, Some(callback), 1);
                drop(Box::from_raw(state));
                return Err("tray icon unavailable".into());
            }
            if WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) == 0 {
                follow::set_pause(app, follow::UNAVAILABLE, true);
            }
            let _ = RegisterHotKey(hwnd, HOTKEY_ID, MOD_WIN | MOD_ALT, 0x41);
        }
    }
    Ok(())
}

unsafe extern "system" fn callback(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    id: usize,
    state: usize,
) -> LRESULT {
    let app = &*(state as *const AppHandle);
    if msg == WM_NCDESTROY {
        KillTimer(hwnd, follow::TIMER);
        if !app.state::<Host>().verify {
            UnregisterHotKey(hwnd, HOTKEY_ID);
            WTSUnRegisterSessionNotification(hwnd);
            Shell_NotifyIconW(
                NIM_DELETE,
                &NOTIFYICONDATAW {
                    cbSize: size_of::<NOTIFYICONDATAW>() as u32,
                    hWnd: hwnd,
                    uID: 1,
                    ..Default::default()
                },
            );
        }
        RemoveWindowSubclass(hwnd, Some(callback), id);
        drop(Box::from_raw(state as *mut AppHandle));
    } else if msg == WM_TIMER && w == follow::TIMER {
        follow::tick(app);
        return 0;
    } else if msg == WM_HOTKEY && w as i32 == HOTKEY_ID {
        super::toggle_hotkey_bubble(app);
        return 0;
    } else if msg == WM_WTSSESSION_CHANGE {
        match w as u32 {
            WTS_SESSION_LOCK => follow::set_pause(app, follow::LOCKED, true),
            WTS_SESSION_UNLOCK => follow::set_pause(app, follow::LOCKED, false),
            WTS_REMOTE_DISCONNECT | WTS_CONSOLE_DISCONNECT | WTS_SESSION_LOGOFF => {
                follow::set_pause(app, follow::DISCONNECTED, true)
            }
            WTS_REMOTE_CONNECT | WTS_CONSOLE_CONNECT | WTS_SESSION_LOGON => {
                follow::set_pause(app, follow::DISCONNECTED, false)
            }
            _ => {}
        }
    } else if msg == WM_POWERBROADCAST {
        match w as u32 {
            PBT_APMSUSPEND => follow::set_pause(app, follow::SLEEP, true),
            PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND | PBT_APMRESUMECRITICAL => {
                follow::set_pause(app, follow::SLEEP, false)
            }
            _ => {}
        }
    } else if msg == CALLBACK {
        let app = app.clone();
        let choice = match l as u32 {
            WM_LBUTTONUP => 1,
            WM_RBUTTONUP => {
                if app.state::<Host>().verify {
                    return 0;
                }
                let menu = CreatePopupMenu();
                if menu.is_null() {
                    return 0;
                }
                let host = app.state::<Host>();
                let active_id = (host.last_active_pet.load(Relaxed) as usize).clamp(1, host.count);
                let edit = if host.interaction.any_editor() {
                    "结束编辑"
                } else {
                    "编辑桌宠位置和大小"
                };
                let gaze = if host.interaction.enabled() {
                    "关闭鼠标跟随"
                } else {
                    "开启鼠标跟随"
                };
                let lock_label = if host.is_locked(active_id) {
                    "解锁位置"
                } else {
                    "锁定位置"
                };
                let auto_label = if host.is_lively(active_id) {
                    "切换安静模式"
                } else {
                    "切换活泼模式"
                };
                for (n, label) in [
                    (1, "恢复全部"),
                    (3, edit),
                    (5, lock_label),
                    (6, auto_label),
                    (4, gaze),
                    (2, "退出 AquaAvatar"),
                ] {
                    let text: Vec<u16> = label.encode_utf16().chain([0]).collect();
                    AppendMenuW(menu, MF_STRING, n, text.as_ptr());
                }
                let mut point = POINT::default();
                GetCursorPos(&mut point);
                SetForegroundWindow(hwnd);
                let picked = TrackPopupMenu(
                    menu,
                    TPM_RETURNCMD | TPM_RIGHTBUTTON,
                    point.x,
                    point.y,
                    0,
                    hwnd,
                    ptr::null(),
                );
                DestroyMenu(menu);
                PostMessageW(hwnd, WM_NULL, 0, 0);
                picked
            }
            _ => 0,
        };
        match choice {
            1 => super::restore(&app),
            2 => app.exit(0),
            3 => super::edit_all(&app),
            4 => {
                follow::toggle(&app);
                super::sync_all_pet_ui(&app);
            }
            5 => super::toggle_lock_active(&app),
            6 => super::toggle_autonomy_active(&app),
            _ => {}
        }
        return 0;
    }
    DefSubclassProc(hwnd, msg, w, l)
}
