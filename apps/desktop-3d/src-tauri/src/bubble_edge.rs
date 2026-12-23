//! An expiring, local-only grant for the Aqua bubble that requested it.
//! Raw window coordinates are never serialized. The private lean fixture returns only owner-relative top intervals.
use serde::{Deserialize, Serialize};
use std::{
    sync::mpsc,
    time::{Duration, Instant},
};

const TTL: Duration = Duration::from_secs(300);
const FRESH: Duration = Duration::from_millis(250);
const STILL: Duration = Duration::from_millis(500);
type Rect = [i32; 4];

#[derive(Clone, Copy, Debug, PartialEq)]
struct LeanGeometry {
    bubble: Rect,
    owner: Rect,
    dpi: f64,
}
impl LeanGeometry {
    fn top(self) -> Option<[f64; 3]> {
        let [l, t, r, b] = self.bubble.map(f64::from);
        let [x, y, w, h] = self.owner.map(f64::from);
        let u = self.dpi;
        if !u.is_finite() || u <= 0. || r <= l || b <= t || w <= x || h <= y || b - t <= r - l {
            return None;
        }
        // Actual expanded CSS radius 23 DIP + 8 DIP guard; do not expose rounded tips.
        let lo = ((l - x) / u + 31.).max(0.);
        let hi = ((r - x) / u - 31.).min((w - x) / u);
        let top = (t - y) / u;
        // Screen-space admission only. The overlap is not a 3D contact certificate.
        (hi - lo >= 16. && top >= 0. && top < (h - y) / u).then_some([lo, hi, top])
    }
}
struct Lean {
    session: u64,
    version: u64,
    geometry: LeanGeometry,
    expires: Instant,
}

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
    lean: Option<Lean>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct View {
    version: u64,
    permitted: bool,
    session: Option<u64>,
    phase: Phase,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    lean_check: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    lean_pending: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lean_top: Option<[f64; 3]>,
}

impl Consent {
    fn invalidate(&mut self) {
        self.version += 1;
        self.lease = None;
        self.lean = None;
    }
    fn view_mode(&mut self, expanded: bool) {
        if self.expanded != expanded {
            self.invalidate();
            self.expanded = expanded;
        }
    }
    fn sweep(&mut self, now: Instant, allowed: bool) {
        if self.lean.as_ref().is_some_and(|p| now >= p.expires) {
            self.lean = None;
        }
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
                self.lean = None;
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
            lean_check: false,
            lean_pending: None,
            lean_top: None,
        }
    }
    fn lean_allowed(&self, id: u64, version: u64, now: Instant) -> bool {
        self.expanded
            && self.version == version
            && self.lease.as_ref().is_some_and(|l| {
                l.id == id
                    && l.phase == Phase::Still
                    && now < l.deadline
                    && l.latest
                        .as_ref()
                        .is_some_and(|e| now >= e.last && now.duration_since(e.last) < FRESH)
            })
    }
    fn arm_lean(&mut self, id: u64, version: u64, now: Instant, g: LeanGeometry) -> bool {
        self.lean = None;
        if !self.lean_allowed(id, version, now)
            || self
                .lease
                .as_ref()
                .and_then(|l| l.latest.as_ref())
                .is_none_or(|e| e.rect != g.bubble)
            || g.top().is_none()
        {
            return false;
        }
        self.lean = Some(Lean {
            session: id,
            version,
            geometry: g,
            expires: now + FRESH,
        });
        true
    }
    fn take_lean(&mut self, now: Instant, geometry: Option<LeanGeometry>) -> Option<[f64; 3]> {
        let l = self.lean.take()?;
        if now >= l.expires
            || !self.lean_allowed(l.session, l.version, now)
            || geometry != Some(l.geometry)
        {
            return None;
        }
        l.geometry.top()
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
                    self.lean = None;
                    e.rect = r;
                    e.since = now;
                    l.phase = Phase::Moving;
                } else if now.saturating_duration_since(e.since) >= STILL {
                    l.phase = Phase::Still;
                }
                e.last = now;
            }
            _ => {
                self.lean = None;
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
    Lean { session: u64, version: u64 },
    TakeLean,
    // Fixed private-host geometry control, no caller-supplied position/HWND.
    LeanFixture { shift: bool },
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
            v.lean_pending = Some(g.lean.is_some());
        }
        v
    }
    pub(crate) fn cancel_lean(state: &DesktopHostState) {
        if let Ok(mut g) = state.bubble_edge.lock() {
            g.lean = None;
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
                let state = app.state::<DesktopHostState>();
                if let Ok(mut g) = state.bubble_edge.lock() {
                    if g.binding == Some(key) {
                        g.lean = None;
                        if ended || zero {
                            g.invalidate();
                        }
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
        if window.label() == "main"
            && matches!(req, Request::TakeLean | Request::LeanFixture { .. })
        {
            if !lean_check() {
                return Err("仅限独立非输入验收。".into());
            }
            let permitted = allowed(&state);
            let bubble = app.get_webview_window("bubble");
            if let Request::LeanFixture { shift } = req {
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
                g.lean = None;
                drop(g);
                let [x, y, r, bottom] = own_rect(&window).ok_or("本体不可见。")?.0;
                let target = tauri::PhysicalPosition::new(
                    x + (r - x) / 4 + if shift { 17 } else { 0 },
                    y + (bottom - y) / 2,
                );
                b.set_position(target).map_err(|e| e.to_string())?;
                return status(&state);
            }
            let mut g = state.bubble_edge.lock().map_err(|_| "无法读取本次授权。")?;
            let now = Instant::now();
            g.sweep(now, permitted);
            // Never read geometry with no outstanding click, permit or matching HWND.
            let fresh = g
                .lean
                .as_ref()
                .is_some_and(|l| g.lean_allowed(l.session, l.version, now));
            let scene = if fresh {
                bubble.and_then(|b| {
                    (g.binding == Some(b.hwnd().ok()?.0 as isize))
                        .then(|| geometry(&app, &b))
                        .flatten()
                })
            } else {
                None
            };
            let top = g.take_lean(Instant::now(), scene);
            let mut v = private_view(&g, permitted);
            v.lean_top = top;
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
                g.lean = None;
                if g.lean_allowed(session, version, now) {
                    if let Some(scene) = geometry(&app, &window) {
                        g.arm_lean(session, version, Instant::now(), scene);
                    }
                }
            }
            Request::TakeLean | Request::LeanFixture { .. } => {
                return Err("仅本体验收可领取。".into())
            }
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
}

#[cfg(test)]
mod tests {
    use super::*;
    fn stationary() -> (Consent, LeanGeometry, u64, Instant) {
        let t = Instant::now();
        let geom = LeanGeometry {
            owner: [-1000, 100, -370, 880],
            bubble: [-895, 490, -325, 1210],
            dpi: 1.5,
        };
        let mut consent = Consent::default();
        consent.view_mode(true);
        let (id, _expiry) = consent.grant(consent.version, t, true).unwrap();
        for ms in [0, 120, 240, 360, 480, 600] {
            consent
                .sample(id, t + Duration::from_millis(ms), true, || {
                    Some(geom.bubble)
                })
                .unwrap();
        }
        (consent, geom, id, t + Duration::from_millis(600))
    }
    #[test]
    fn lean_admits_only_a_clipped_flat_segment_inside_the_owner() {
        let (mut s, g, id, t) = stationary();
        assert_eq!(g.top(), Some([101., 419., 260.]));
        assert!(s.take_lean(t, Some(g)).is_none()); // merely seeing this edge cannot select it
        assert!(!s.arm_lean(id, s.version - 1, t, g));
        assert!(!s.arm_lean(
            id,
            s.version,
            t,
            LeanGeometry {
                bubble: [-349, 490, 221, 1210],
                ..g
            }
        ));
        assert!(!s.arm_lean(id, s.version, t, LeanGeometry { dpi: f64::NAN, ..g }));
        assert!(s.arm_lean(id, s.version, t, g));
        assert_eq!(s.take_lean(t, Some(g)), g.top());
        assert!(s.take_lean(t, Some(g)).is_none());
    }
    #[test]
    fn an_unconsumed_click_expires_or_rejects_changes_on_either_window() {
        let (mut s, g, id, t) = stationary();
        let mut shifted = g;
        shifted.owner[0] += 1;
        assert!(s.arm_lean(id, s.version, t, g));
        assert!(s.take_lean(t, Some(shifted)).is_none());
        assert!(s.arm_lean(id, s.version, t, g));
        assert!(s.take_lean(t + FRESH, Some(g)).is_none());
        assert!(s.arm_lean(id, s.version, t, g));
        s.sample(id, t + Duration::from_millis(50), true, || {
            Some([-894, 490, -324, 1210])
        })
        .unwrap();
        assert!(s
            .take_lean(t + Duration::from_millis(51), Some(g))
            .is_none());
        s.end(id);
        assert!(!s.arm_lean(id, s.version, t, g));
    }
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
