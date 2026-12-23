//! Native recovery, controls and exit remain available when the WebView fails.
use super::{desktop, DesktopHostState};
use std::{mem::size_of, ptr};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
    UI::{
        Input::KeyboardAndMouse::{
            RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_NOREPEAT, MOD_WIN,
        },
        Shell::{
            DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass, Shell_NotifyIconW, NIF_ICON,
            NIF_MESSAGE, NIF_STATE, NIF_TIP, NIM_ADD, NIM_DELETE, NIS_HIDDEN, NOTIFYICONDATAW,
        },
        WindowsAndMessaging::*,
    },
};

const CALLBACK: u32 = WM_APP + 81;
const HOTKEY_ID: i32 = 0x4151;
const SUBCLASS_ID: usize = 1;
const TRAY_EVENT: &str = "aqua:tray";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
enum Action {
    ToggleVisibility = 1,
    Chat,
    Edit,
    Form,
    Settings,
    Exit,
}

impl Action {
    fn from_menu(id: u32) -> Option<Self> {
        match id {
            1 => Some(Self::ToggleVisibility),
            2 => Some(Self::Chat),
            3 => Some(Self::Edit),
            4 => Some(Self::Form),
            5 => Some(Self::Settings),
            6 => Some(Self::Exit),
            _ => None,
        }
    }

    fn payload(self) -> Option<&'static str> {
        match self {
            Self::Chat => Some("chat"),
            Self::Edit => Some("edit"),
            Self::Form => Some("form"),
            Self::Settings => Some("settings"),
            _ => None,
        }
    }
}

struct TrayState {
    app: AppHandle,
    taskbar_created: u32,
    hotkey_registered: bool,
}

fn notification(hwnd: HWND) -> NOTIFYICONDATAW {
    let mut data = NOTIFYICONDATAW {
        cbSize: size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: hwnd,
        uID: 1,
        uFlags: NIF_ICON | NIF_TIP | NIF_MESSAGE,
        uCallbackMessage: CALLBACK,
        ..Default::default()
    };
    // SAFETY: hwnd belongs to the main native window. The returned icons
    // remain owned by Windows or the existing window.
    unsafe {
        data.hIcon = SendMessageW(hwnd, WM_GETICON, ICON_SMALL as usize, 0) as HICON;
        if data.hIcon.is_null() {
            data.hIcon = LoadIconW(ptr::null_mut(), IDI_APPLICATION);
        }
    }
    for (dest, src) in data
        .szTip
        .iter_mut()
        .zip("Aqua · 单击恢复，右键菜单".encode_utf16())
    {
        *dest = src;
    }
    if desktop::verifying() {
        data.uFlags |= NIF_STATE;
        data.dwState = NIS_HIDDEN;
        data.dwStateMask = NIS_HIDDEN;
    }
    data
}

fn restore(window: &WebviewWindow) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())?;
    window.unminimize().map_err(|e| e.to_string())?;
    // The tray and hotkey are the native escape hatch from a completely
    // click-through pet, including when the frontend cannot handle events.
    if let Err(error) = window.set_ignore_cursor_events(false) {
        eprintln!("Aqua could not reset cursor pass-through: {error}");
    } else if let Err(error) = window.state::<DesktopHostState>().set_click_through(false) {
        eprintln!("Aqua could not synchronize cursor pass-through: {error}");
    }
    // Explicit click/hotkey can request focus. Windows may refuse focus
    // depending on its foreground policy, but the restored pet is visible.
    let _ = window.set_focus();
    Ok(())
}

fn taskbar_fallback(window: &WebviewWindow) -> Result<(), String> {
    if desktop::verifying() {
        return Err("系统托盘注册失败。".into());
    }
    window.set_skip_taskbar(false).map_err(|e| e.to_string())?;
    restore(window)
}

/// Install on the window's native UI thread after DesktopHostState is managed.
/// A failed Explorer tray registration falls back to a visible taskbar entry;
/// the subclass listens for Explorer restarts and can re-create the icon.
pub fn install(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
    let message: Vec<u16> = "TaskbarCreated".encode_utf16().chain([0]).collect();
    // SAFETY: this is called by setup on the window's UI thread. The boxed
    // data belongs to that subclass until WM_NCDESTROY.
    unsafe {
        let taskbar_created = RegisterWindowMessageW(message.as_ptr());
        let state = Box::into_raw(Box::new(TrayState {
            app: app.clone(),
            taskbar_created,
            hotkey_registered: false,
        }));
        if SetWindowSubclass(hwnd, Some(callback), SUBCLASS_ID, state as usize) == 0 {
            drop(Box::from_raw(state));
            eprintln!("Aqua tray callback unavailable; restoring the taskbar.");
            return taskbar_fallback(window);
        }
        if !desktop::verifying() && app.config().identifier != desktop::PREVIEW_ID {
            (*state).hotkey_registered =
                RegisterHotKey(hwnd, HOTKEY_ID, MOD_WIN | MOD_ALT | MOD_NOREPEAT, 0x41) != 0;
            if !(*state).hotkey_registered {
                eprintln!("Aqua Win+Alt+A shortcut is unavailable; use the tray icon.");
            }
        }
        if Shell_NotifyIconW(NIM_ADD, &notification(hwnd)) == 0 {
            eprintln!("Aqua tray unavailable; restoring the taskbar.");
            return taskbar_fallback(window);
        }
    }
    window.set_skip_taskbar(true).map_err(|e| e.to_string())
}

fn emit(app: &AppHandle, payload: &'static str) {
    if app.emit_to("main", TRAY_EVENT, payload).is_err() {
        eprintln!("Aqua tray event could not reach the desktop UI.");
    }
}

pub(super) fn show(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    restore(window)?;
    emit(app, "show");
    Ok(())
}

pub(super) fn hide(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    let _idle=super::bubble::idle_transition(app,true);
    app.state::<super::DesktopHostState>().chat.revoke_voice();
    super::readback::revoke(app,&app.state::<DesktopHostState>());
    if let Some(bubble)=app.get_webview_window("bubble"){let _=bubble.emit("aqua:voice-stop",());}
    desktop::revoke_tray(&app.state::<DesktopHostState>())?;
    if let Some(bubble) = app.get_webview_window("bubble") {
        bubble.hide().map_err(|e| e.to_string())?;
    }
    window.hide().map_err(|e| e.to_string())?;
    emit(app, "hide");
    Ok(())
}

fn dispatch(app: &AppHandle, action: Action) -> Result<(), String> {
    if action == Action::Exit {
        super::readback::revoke(app,&app.state::<DesktopHostState>());
        if let Err(error) = desktop::revoke_tray(&app.state::<DesktopHostState>()) {
            eprintln!("Aqua tray could not persist shutdown: {error}");
        }
        app.exit(0);
        return Ok(());
    }
    let window = app.get_webview_window("main").ok_or("桌宠窗口不存在。")?;
    let visible = window.is_visible().map_err(|e| e.to_string())?;
    if action == Action::ToggleVisibility {
        return if visible {
            hide(app, &window)
        } else {
            show(app, &window)
        };
    }
    show(app, &window)?;
    if let Some(payload) = action.payload() {
        emit(app, payload);
    }
    Ok(())
}

unsafe fn menu(hwnd: HWND, visible: bool) -> Option<Action> {
    let popup = CreatePopupMenu();
    if popup.is_null() {
        return None;
    }
    let result = (|| {
        for (action, label) in [
            (
                Action::ToggleVisibility,
                if visible {
                    "隐藏桌宠"
                } else {
                    "显示桌宠"
                },
            ),
            (Action::Chat, "聊天"),
            (Action::Edit, "编辑位置和大小"),
            (Action::Form, "切换形态"),
            (Action::Settings, "设置"),
            (Action::Exit, "退出 Aqua"),
        ] {
            let text: Vec<u16> = label.encode_utf16().chain([0]).collect();
            if AppendMenuW(popup, MF_STRING, action as usize, text.as_ptr()) == 0 {
                return None;
            }
        }
        let mut point = POINT::default();
        if GetCursorPos(&mut point) == 0 {
            return None;
        }
        SetForegroundWindow(hwnd);
        let result = TrackPopupMenu(
            popup,
            TPM_RETURNCMD | TPM_RIGHTBUTTON,
            point.x,
            point.y,
            0,
            hwnd,
            ptr::null(),
        );
        PostMessageW(hwnd, WM_NULL, 0, 0);
        Action::from_menu(result as u32)
    })();
    DestroyMenu(popup);
    result
}

unsafe extern "system" fn callback(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    id: usize,
    data: usize,
) -> LRESULT {
    let state = &*(data as *const TrayState);
    if msg == WM_NCDESTROY {
        if state.hotkey_registered {
            UnregisterHotKey(hwnd, HOTKEY_ID);
        }
        Shell_NotifyIconW(
            NIM_DELETE,
            &NOTIFYICONDATAW {
                cbSize: size_of::<NOTIFYICONDATAW>() as u32,
                hWnd: hwnd,
                uID: 1,
                ..Default::default()
            },
        );
        RemoveWindowSubclass(hwnd, Some(callback), id);
        drop(Box::from_raw(data as *mut TrayState));
        return DefSubclassProc(hwnd, msg, w, l);
    }
    // Clone the handle ahead of a nested native menu or UI dispatch.
    let app = state.app.clone();
    if state.taskbar_created != 0 && msg == state.taskbar_created {
        if let Some(window) = app.get_webview_window("main") {
            if Shell_NotifyIconW(NIM_ADD, &notification(hwnd)) == 0 {
                let _ = taskbar_fallback(&window);
                emit(&app, "show");
            } else {
                let _ = window.set_skip_taskbar(true);
            }
        }
        return 0;
    }
    if desktop::verifying() {
        return DefSubclassProc(hwnd, msg, w, l);
    }
    let result = if msg == WM_HOTKEY && w as i32 == HOTKEY_ID {
        Some(dispatch(&app, Action::Chat))
    } else if msg == CALLBACK {
        match l as u32 {
            WM_LBUTTONUP => Some(
                app.get_webview_window("main")
                    .ok_or_else(|| "桌宠窗口不存在。".to_owned())
                    .and_then(|window| show(&app, &window)),
            ),
            WM_RBUTTONUP => app
                .get_webview_window("main")
                .and_then(|window| menu(hwnd, window.is_visible().unwrap_or(false)))
                .map(|action| dispatch(&app, action)),
            _ => None,
        }
    } else {
        return DefSubclassProc(hwnd, msg, w, l);
    };
    if let Some(Err(error)) = result {
        eprintln!("Aqua tray operation failed: {error}");
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_menu_ids_and_renderer_events_are_stable() {
        for (index, payload) in ["chat", "edit", "form", "settings"].into_iter().enumerate() {
            assert_eq!(
                Action::from_menu(index as u32 + 2).unwrap().payload(),
                Some(payload)
            );
        }
        assert_eq!(Action::from_menu(1), Some(Action::ToggleVisibility));
        assert_eq!(Action::from_menu(6), Some(Action::Exit));
        assert_eq!(Action::from_menu(0), None);
        assert_eq!(Action::from_menu(7), None);
    }
}
