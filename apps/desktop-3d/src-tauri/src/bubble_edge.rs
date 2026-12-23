//! An expiring, local-only grant for the Aqua bubble that requested it.
//! Coordinates are never serialized. No window picker, screenshot, or other process is involved.
use serde::{Deserialize, Serialize};
use std::{
    sync::mpsc,
    time::{Duration, Instant},
};

const TTL: Duration = Duration::from_secs(300);
const FRESH: Duration = Duration::from_millis(250);
const STILL: Duration = Duration::from_millis(500);
type Rect = [i32; 4];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Phase {
    Off,
    Waiting,
    Moving,
    Still,
}

struct Evidence {
    rect: Rect,
    since: Instant,
    last: Instant,
}
struct Lease {
    id: u64,
    deadline: Instant,
    latest: Option<Evidence>,
    phase: Phase,
    // Dropping the only sender wakes the deadline worker immediately on revoke.
    _wake: mpsc::Sender<()>,
}
#[derive(Default)]
pub(crate) struct Consent {
    expanded: bool,
    #[cfg(feature = "desktop-tauri")]
    binding: Option<isize>,
    version: u64,
    lease: Option<Lease>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct View {
    version: u64,
    permitted: bool,
    session: Option<u64>,
    phase: Phase,
}

impl Consent {
    fn invalidate(&mut self) {
        self.version += 1;
        self.lease = None;
    }
    fn view_mode(&mut self, expanded: bool) {
        if self.expanded != expanded {
            self.invalidate();
            self.expanded = expanded;
        }
    }
    fn sweep(&mut self, now: Instant, allowed: bool) {
        if self
            .lease
            .as_ref()
            .is_some_and(|l| !allowed || !self.expanded || now >= l.deadline)
        {
            self.invalidate();
        } else if let Some(l) = &mut self.lease {
            if l.latest
                .as_ref()
                .is_some_and(|e| now.saturating_duration_since(e.last) >= FRESH)
            {
                l.latest = None;
                if l.phase != Phase::Waiting {
                    l.phase = Phase::Waiting;
                    self.version += 1;
                }
            }
        }
    }
    fn view(&self, allowed: bool) -> View {
        View {
            version: self.version,
            permitted: self.expanded && allowed,
            session: self.lease.as_ref().map(|l| l.id),
            phase: self.lease.as_ref().map_or(Phase::Off, |l| l.phase),
        }
    }
    fn grant(
        &mut self,
        version: u64,
        at: Instant,
        allowed: bool,
    ) -> Result<(u64, mpsc::Receiver<()>), String> {
        self.sweep(at, allowed);
        if !allowed || !self.expanded || self.version != version || self.lease.is_some() {
            return Err("窗口状态已变化，请在展开的状态页重新允许。".into());
        }
        self.version += 1;
        let (send, receive) = mpsc::channel();
        self.lease = Some(Lease {
            id: self.version,
            deadline: at + TTL,
            latest: None,
            phase: Phase::Waiting,
            _wake: send,
        });
        Ok((self.version, receive))
    }
    fn end(&mut self, id: u64) {
        if self.lease.as_ref().is_some_and(|l| l.id == id) {
            self.invalidate();
        }
    }
    fn sample(
        &mut self,
        id: u64,
        now: Instant,
        allowed: bool,
        read: impl FnOnce() -> Option<Rect>,
    ) -> Result<(), String> {
        self.sweep(now, allowed);
        let l = self
            .lease
            .as_mut()
            .filter(|l| l.id == id)
            .ok_or("本次窗框感知已停止。")?;
        // Read the window only after checking the bound session, while revoke is serialized.
        let Some(r) = read().filter(|r| r[2] > r[0] && r[3] > r[1]) else {
            self.invalidate();
            return Ok(());
        };
        let before = l.phase;
        match &mut l.latest {
            Some(e) if now.saturating_duration_since(e.last) < FRESH => {
                if e.rect != r {
                    e.rect = r;
                    e.since = now;
                    l.phase = Phase::Moving;
                } else if now.saturating_duration_since(e.since) >= STILL {
                    l.phase = Phase::Still;
                }
                e.last = now;
            }
            _ => {
                l.latest = Some(Evidence {
                    rect: r,
                    since: now,
                    last: now,
                });
                l.phase = Phase::Waiting;
            }
        }
        // The view version also orders status and sample results across the same grant.
        if before != l.phase {
            self.version += 1;
        }
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Request {
    Allow { version: u64 },
    Stop { session: u64 },
    Sample { session: u64 },
}

#[cfg(feature = "desktop-tauri")]
pub(crate) mod host {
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
        if !cfg!(debug_assertions) || !std::env::args().any(|a| matches!(a.as_str(), "--verify-bubble-geometry" | "--verify-toy-play")) {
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
        use windows_sys::Win32::System::{StationsAndDesktops::{GetThreadDesktop,GetUserObjectInformationW,UOI_IO},Threading::GetCurrentThreadId};
        if !on_named_scratch_desktop(){return false;}
        let mut receiving=1i32;
        let mut needed=0u32;
        let ok=unsafe{GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()),UOI_IO,
            (&mut receiving as *mut i32).cast(),std::mem::size_of::<i32>() as u32,&mut needed)};
        ok!=0 && needed==std::mem::size_of::<i32>() as u32 && receiving==0
    }
    fn allowed(state: &DesktopHostState) -> bool {
        desktop::edge_allowed(state)
            && state
                .mode
                .lock()
                .is_ok_and(|m| *m == HostAvatarMode::DesktopCutout)
    }
    pub(crate) fn status(state: &DesktopHostState) -> Result<View, String> {
        let permitted = allowed(state);
        let mut g = state.bubble_edge.lock().map_err(|_| "无法读取本次授权。")?;
        g.sweep(Instant::now(), permitted);
        Ok(g.view(permitted))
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
        }
        let app = app.clone();
        // Only lifecycle notifications of the window we just created; no desktop/window enumeration.
        window.on_window_event(move |event| {
            let ended = matches!(event, tauri::WindowEvent::Destroyed);
            let zero = matches!(event,tauri::WindowEvent::Resized(s) if s.width==0||s.height==0);
            if ended || zero {
                let state = app.state::<DesktopHostState>();
                if let Ok(mut g) = state.bubble_edge.lock() {
                    if g.binding == Some(key) {
                        g.invalidate();
                        if ended {
                            g.expanded = false;
                            g.binding = None;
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
        Ok(g.view(permitted))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn consent_precedes_reads_and_stale_closes_cannot_cancel_a_new_session() {
        let mut s = Consent::default();
        let t = Instant::now();
        let never = || panic!("unapproved HWND read");
        assert!(s.grant(0, t, true).is_err());
        assert!(s.sample(0, t, true, never).is_err());
        s.view_mode(true);
        let prev = s.version;
        s.invalidate();
        assert!(s.grant(prev, t, true).is_err());
        let (one, worker) = s.grant(s.version, t, true).unwrap();
        assert!(s.grant(s.version, t, true).is_err());
        s.end(one);
        assert!(matches!(
            worker.try_recv(),
            Err(mpsc::TryRecvError::Disconnected)
        ));
        let (two, _) = s.grant(s.version, t, true).unwrap();
        s.end(one);
        assert_eq!(s.view(true).session, Some(two));
        assert!(s.sample(one, t, true, never).is_err());
        assert!(s.sample(two, t, false, never).is_err());
        assert!(s.lease.is_none());
        assert!(
            serde_json::from_str::<Request>(r#"{"op":"sample","session":9,"hwnd":1}"#).is_err()
        );
    }
    #[test]
    fn stationary_requires_continuous_samples_and_only_one_recent_rect_survives_until_deadline() {
        let mut s = Consent::default();
        let t = Instant::now();
        s.view_mode(true);
        let (id, _) = s.grant(s.version, t, true).unwrap();
        let r = [-242, 65, -42, 265];
        let moved = [-238, 65, -38, 265];
        for (ms, rect, expect) in [
            (0, r, Phase::Waiting),
            (200, r, Phase::Waiting),
            (400, r, Phase::Waiting),
            (500, r, Phase::Still),
            (610, moved, Phase::Moving),
            (800, moved, Phase::Moving),
            (1000, moved, Phase::Moving),
            (1110, moved, Phase::Still),
        ] {
            s.sample(id, t + Duration::from_millis(ms), true, || Some(rect))
                .unwrap();
            assert_eq!(s.view(true).phase, expect);
        }
        // A status-only refresh after a sampling gap must not continue to claim 'still'.
        let previous = s.version;
        s.sweep(t + Duration::from_millis(1500), true);
        assert!(s.version > previous);
        assert_eq!(s.view(true).phase, Phase::Waiting);
        assert!(s.lease.as_ref().unwrap().latest.is_none());
        assert!(s
            .sample(id, t + TTL, true, || panic!("expired HWND read"))
            .is_err());
        assert!(s.lease.is_none());
        let (next, _) = s.grant(s.version, t + TTL, true).unwrap();
        s.sample(next, t + TTL, true, || None).unwrap();
        assert!(s.view(true).session.is_none());
        assert!(s
            .sample(next, t + TTL, true, || panic!("hidden HWND read"))
            .is_err());
        assert!(Consent::default().lease.is_none());
    }
}
