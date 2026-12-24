//! Native geometry receipts for the explicitly granted Aqua-owned window.
use super::*;
use crate::{desktop, DesktopHostState, HostAvatarMode};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    UI::WindowsAndMessaging::{GetWindowRect, IsIconic, IsWindowVisible},
};

pub(crate) fn check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a| a == "--verify-bubble-geometry")
}
/// A graphical verification may show its *own* bubble, only on the runner's non-input
/// desktop. Bare flags on the user's desktop fail closed before any windows are shown.
pub(crate) fn private_test_desktop() -> bool {
    if !cfg!(debug_assertions)
        || !std::env::args()
            .any(|a| matches!(a.as_str(), "--verify-bubble-geometry" | "--verify-toy-play"))
    {
        return false;
    }
    on_named_scratch_desktop()
}
/// OS ownership test shared with the isolated release-package check. This alone grants no input/window capabilities.
pub(crate) fn on_named_scratch_desktop() -> bool {
    use windows_sys::Win32::System::{
        StationsAndDesktops::{GetThreadDesktop, GetUserObjectInformationW, UOI_NAME},
        Threading::GetCurrentThreadId,
    };
    let Some(expected) = std::env::var("AQUA_VERIFY_PRIVATE_DESKTOP")
        .ok()
        .filter(|n| n.starts_with("AquaConsent-") && n.len() < 96)
    else {
        return false;
    };
    let mut buf = [0u16; 128];
    let mut bytes = 0;
    let ok = unsafe {
        GetUserObjectInformationW(
            GetThreadDesktop(GetCurrentThreadId()),
            UOI_NAME,
            buf.as_mut_ptr().cast(),
            256,
            &mut bytes,
        )
    };
    ok != 0
        && bytes >= 2
        && bytes <= 256
        && String::from_utf16_lossy(&buf[..(bytes / 2 - 1) as usize]) == expected
}
// Query only this thread's own desktop. A matching scratch name alone
// does not prove that the desktop is not currently receiving user input.
pub(crate) fn on_named_non_input_scratch_desktop() -> bool {
    use windows_sys::Win32::System::{
        StationsAndDesktops::{GetThreadDesktop, GetUserObjectInformationW, UOI_IO},
        Threading::GetCurrentThreadId,
    };
    if !on_named_scratch_desktop() {
        return false;
    }
    let mut receiving = 1i32;
    let mut needed = 0u32;
    let ok = unsafe {
        GetUserObjectInformationW(
            GetThreadDesktop(GetCurrentThreadId()),
            UOI_IO,
            (&mut receiving as *mut i32).cast(),
            std::mem::size_of::<i32>() as u32,
            &mut needed,
        )
    };
    ok != 0 && needed == std::mem::size_of::<i32>() as u32 && receiving == 0
}
fn allowed(state: &DesktopHostState) -> bool {
    desktop::edge_allowed(state)
        && state
            .mode
            .lock()
            .is_ok_and(|m| *m == HostAvatarMode::DesktopCutout)
}
pub(crate) fn lean_check() -> bool {
    check()
        && std::env::args().any(|v| v == "--with-bubble-lean")
        && on_named_non_input_scratch_desktop()
}
fn own_rect(window: &WebviewWindow) -> Option<(Rect, f64)> {
    let hwnd = window.hwnd().ok()?.0 as HWND;
    let mut r = RECT::default();
    if unsafe {
        IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 || GetWindowRect(hwnd, &mut r) == 0
    } {
        return None;
    }
    let rect = [r.left, r.top, r.right, r.bottom];
    // Undecorated own hosts. Refuse non-client discrepancies, not guess a painted border.
    let p = window.inner_position().ok()?;
    let s = window.inner_size().ok()?;
    if rect
        != [
            p.x,
            p.y,
            p.x.checked_add(i32::try_from(s.width).ok()?)?,
            p.y.checked_add(i32::try_from(s.height).ok()?)?,
        ]
    {
        return None;
    }
    let scale = window.scale_factor().ok()?;
    if !scale.is_finite() || scale <= 0. {
        return None;
    }
    Some((rect, scale))
}
fn geometry(app: &AppHandle, bubble: &WebviewWindow) -> Option<LeanGeometry> {
    let main = app.get_webview_window("main")?;
    let (b, bdpi) = own_rect(bubble)?;
    let (owner, dpi) = own_rect(&main)?;
    (bdpi == dpi).then_some(LeanGeometry {
        bubble: b,
        owner,
        dpi,
    })
}
fn private_view(g: &Consent, permitted: bool) -> View {
    let mut v = g.view(permitted);
    if lean_check() {
        v.lean_check = true;
        v.lean_pending = Some(g.lean.as_ref().is_some_and(|l| !l.active));
    }
    v
}
pub(crate) fn cancel_lean(state: &DesktopHostState) {
    if let Ok(mut g) = state.bubble_edge.lock() {
        g.retreat_lean(Instant::now());
    }
}
pub(crate) fn close(state: &DesktopHostState) {
    let permitted = allowed(state);
    if let Ok(mut g) = state.bubble_edge.lock() {
        g.close(Instant::now(), permitted);
    }
}
pub(crate) fn freeze_follow(state: &DesktopHostState) -> bool {
    if !lean_check() {
        return false;
    }
    let permitted = allowed(state);
    state.bubble_edge.lock().is_ok_and(|mut g| {
        g.sweep(Instant::now(), permitted);
        g.lean.is_some()
    })
}
// No geometry or title lookup; the consent object already tracks the own bubble.
pub(crate) fn idle_absence(state:&DesktopHostState)->Option<(bool,bool)>{
    let g=state.bubble_edge.lock().ok()?;
    Some((g.binding.is_none(),g.witnessed_bubble_destroyed))
}
pub(crate) fn idle_busy(state:&DesktopHostState)->Option<bool>{
    let permitted=allowed(state);
    let mut g=state.bubble_edge.lock().ok()?;
    g.sweep(Instant::now(),permitted);
    Some(g.lease.is_some()||g.lean.is_some()||g.clearance.is_some())
}
pub(crate) fn status(state: &DesktopHostState) -> Result<View, String> {
    let permitted = allowed(state);
    let mut g = state.bubble_edge.lock().map_err(|_| "无法读取本次授权。")?;
    g.sweep(Instant::now(), permitted);
    Ok(private_view(&g, permitted))
}
pub(crate) fn mode(state: &DesktopHostState, expanded: bool) {
    if let Ok(mut g) = state.bubble_edge.lock() {
        g.view_mode(expanded);
    }
}
pub(crate) fn bind(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    let key = window.hwnd().map_err(|_| "对话窗未就绪。")?.0 as isize;
    {
        let state = app.state::<DesktopHostState>();
        let mut g = state.bubble_edge.lock().map_err(|_| "无法绑定对话窗。")?;
        g.invalidate();
        g.expanded = false;
        g.binding = Some(key);
        g.witnessed_bubble_destroyed = false;
    }
    // Register the main owner events once per actual main HWND, not per bubble reopen.
    if let Some(main) = app.get_webview_window("main") {
        let owner = main.hwnd().map_err(|_| "本体未就绪。")?.0 as isize;
        let state = app.state::<DesktopHostState>();
        let install = {
            let mut g = state.bubble_edge.lock().map_err(|_| "无法绑定本体。")?;
            let changed = g.owner_binding != Some(owner);
            g.owner_binding = Some(owner);
            changed
        };
        if install {
            let a = app.clone();
            main.on_window_event(move |event| {
                if matches!(
                    event,
                    tauri::WindowEvent::Moved(_)
                        | tauri::WindowEvent::Resized(_)
                        | tauri::WindowEvent::ScaleFactorChanged { .. }
                        | tauri::WindowEvent::Destroyed
                ) {
                    if let Ok(mut g) = a.state::<DesktopHostState>().bubble_edge.lock() {
                        if g.owner_binding == Some(owner) {
                            if matches!(event, tauri::WindowEvent::Destroyed) {
                                g.invalidate();
                            } else {
                                g.retreat_lean(Instant::now());
                            }
                        }
                    }
                }
            });
        }
    }
    let app = app.clone();
    // Only lifecycle notifications of the window we just created; no desktop/window enumeration.
    window.on_window_event(move |event| {
        let ended = matches!(event, tauri::WindowEvent::Destroyed);
        let zero = matches!(event,tauri::WindowEvent::Resized(s) if s.width==0||s.height==0);
        let moved = matches!(
            event,
            tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::ScaleFactorChanged { .. }
        );
        if ended || zero || moved {
            super::super::bubble::idle_window_changed(&app);
            let state = app.state::<DesktopHostState>();
            if let Ok(mut g) = state.bubble_edge.lock() {
                if g.binding == Some(key) {
                    g.retreat_lean(Instant::now());
                    if ended {
                        g.destroyed(Instant::now());
                    } else if zero {
                        g.invalidate();
                    }
                    if ended {
                        g.expanded = false;
                        g.binding = None;
                        g.witnessed_bubble_destroyed = true;
                    }
                }
            };
        }
    });
    Ok(())
}
pub(crate) fn revoke(state: &DesktopHostState) {
    if let Ok(mut g) = state.bubble_edge.lock() {
        g.invalidate();
    }
}
#[tauri::command]
pub(crate) fn bubble_edge_control(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopHostState>,
    req: Request,
) -> Result<View, String> {
    let _idle=super::super::bubble::idle_transition(&app,matches!(&req,Request::Allow{..}|Request::Stop{..}|Request::Lean{..}));
    if window.label() == "main"
        && matches!(
            req,
            Request::TakeLean
                | Request::SampleLean { .. }
                | Request::EndLean { .. }
                | Request::SampleClearance { .. }
                | Request::EndClearance { .. }
                | Request::VerifyBubbleAbsent
                | Request::LeanFixture { .. }
        )
    {
        if !lean_check() {
            return Err("仅限独立非输入验收。".into());
        }
        let permitted = allowed(&state);
        let bubble = app.get_webview_window("bubble");
        if let Request::VerifyBubbleAbsent = req {
            // The native destruction callback clears this exact registered binding. No OS enumeration.
            let g = state
                .bubble_edge
                .lock()
                .map_err(|_| "无法确认对话窗寿命。")?;
            let absent = bubble.is_none() && g.binding.is_none();
            let mut v = private_view(&g, permitted);
            v.bubble_absent = Some(absent);
            v.destroyed = Some(absent && g.witnessed_bubble_destroyed);
            return Ok(v);
        }
        if let Request::LeanFixture { shift, placement } = req {
            let b = bubble.ok_or("对话窗未就绪。")?;
            let mut g = state.bubble_edge.lock().map_err(|_| "无法读取本次授权。")?;
            if !permitted
                || g.binding != Some(b.hwnd().map_err(|_| "对话窗已关闭。")?.0 as isize)
                || !g.expanded
                || g.lease.is_none()
            {
                return Err("需要实际展开的已许可对话窗。".into());
            }
            // It is the existing conversation HWND, not a surrogate window. Revoke before move.
            g.retreat_lean(Instant::now());
            drop(g);
            let [x, y, r, bottom] = own_rect(&window).ok_or("本体不可见。")?.0;
            let bb = own_rect(&b).ok_or("对话窗不可见。")?.0;
            let target = if shift {
                tauri::PhysicalPosition::new(bb[0] + 17, bb[1])
            } else if let Some(kind) = placement {
                // Prespecified test layout for the two actual windows. Same DIP height at any DPI,
                // no input request/GLB/collision data accepted here, never reposition the avatar.
                let scale = window.scale_factor().map_err(|e| e.to_string())?;
                let top_dip = match kind {
                    LeanPlacement::Center => 282.6666667,
                    LeanPlacement::Raised => 281.3333333,
                };
                tauri::PhysicalPosition::new(
                    x + (r - x - (bb[2] - bb[0])) / 2,
                    y + (top_dip * scale).round() as i32,
                )
            } else {
                tauri::PhysicalPosition::new(x + (r - x) / 4, y + (bottom - y) / 2)
            };
            b.set_position(target).map_err(|e| e.to_string())?;
            return status(&state);
        }
        let mut g = state.bubble_edge.lock().map_err(|_| "无法读取本次授权。")?;
        let now = Instant::now();
        g.sweep(now, permitted);
        if let Request::EndClearance { attempt } = req {
            g.end_clearance(attempt);
            return Ok(private_view(&g, permitted));
        }
        if let Request::SampleClearance { attempt } = req {
            let owner = g.owner_binding == window.hwnd().ok().map(|h| h.0 as isize);
            let scene = if owner && g.clear_readable(attempt, now, permitted) {
                bubble.as_ref().and_then(|b| {
                    (g.binding == Some(b.hwnd().ok()?.0 as isize))
                        .then(|| geometry(&app, b))
                        .flatten()
                })
            } else {
                None
            };
            let absent = owner
                && bubble.is_none()
                && g.binding.is_none()
                && g.witnessed_bubble_destroyed;
            let witness =
                g.clearance_view(attempt, Instant::now(), owner && permitted, scene, absent);
            let mut v = private_view(&g, permitted);
            v.clearance = Some(witness);
            return Ok(v);
        }
        if let Request::EndLean { attempt } = req {
            g.end_lean(attempt);
            return Ok(private_view(&g, permitted));
        }
        let attempt = if let Request::SampleLean { attempt } = req {
            Some(attempt)
        } else {
            None
        };
        // No OS geometry read on repeated begin, stale sample or stale end.
        let fresh = g.lean_readable(attempt, now)
            && g.owner_binding == window.hwnd().ok().map(|h| h.0 as isize);
        let scene = if fresh {
            bubble.and_then(|b| {
                (g.binding == Some(b.hwnd().ok()?.0 as isize))
                    .then(|| geometry(&app, &b))
                    .flatten()
            })
        } else {
            None
        };
        let snap = g.observe_lean(attempt, Instant::now(), scene);
        let mut v = private_view(&g, permitted);
        v.lean_top = snap.as_ref().map(|s| s.top_dip);
        v.lean_snapshot = snap;
        return Ok(v);
    }
    if window.label() != "bubble" {
        return Err("请从 Aqua 对话窗的状态页操作。".into());
    }
    let h = window.hwnd().map_err(|_| "对话窗已关闭。")?.0 as HWND;
    let permitted = allowed(&state);
    let mut g = state.bubble_edge.lock().map_err(|_| "无法读取本次授权。")?;
    if g.binding != Some(h as isize) {
        return Err("这个对话窗已失效。".into());
    }
    let now = Instant::now();
    g.sweep(now, permitted);
    match req {
        Request::Allow { version } => {
            let (id, rx) = g.grant(version, now, permitted)?;
            std::thread::spawn(move || {
                if matches!(rx.recv_timeout(TTL), Err(mpsc::RecvTimeoutError::Timeout)) {
                    if let Ok(mut g) = app.state::<DesktopHostState>().bubble_edge.lock() {
                        g.end(id);
                    }
                }
            });
        }
        Request::Stop { session } => g.end(session),
        Request::Lean { session, version } => {
            if !lean_check() {
                return Err("仅限独立非输入验收。".into());
            }
            // Click and geometrical consent are separate. No extra read before valid authorization.
            if g.lean.is_none() && g.lean_allowed(session, version, now) {
                if let Some(scene) = geometry(&app, &window) {
                    g.arm_lean(session, version, Instant::now(), scene);
                }
            }
        }
        Request::TakeLean
        | Request::SampleLean { .. }
        | Request::EndLean { .. }
        | Request::SampleClearance { .. }
        | Request::EndClearance { .. }
        | Request::VerifyBubbleAbsent
        | Request::LeanFixture { .. } => return Err("仅本体验收可领取。".into()),
        Request::Sample { session } => g.sample(session, now, permitted, || {
            // The handle is the calling Aqua WebView; IPC has no handle, path or title field.
            // WS_VISIBLE is not proof of an unobscured edge. No gaze/contact follows this measurement.
            let mut r = RECT::default();
            unsafe {
                (IsWindowVisible(h) != 0 && IsIconic(h) == 0 && GetWindowRect(h, &mut r) != 0)
                    .then_some([r.left, r.top, r.right, r.bottom])
            }
        })?,
    }
    Ok(private_view(&g, permitted))
}
