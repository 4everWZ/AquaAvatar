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
const LEAN_LIMIT: Duration = Duration::from_secs(12);
// The recorded gentle return needs about 3.4 s; this never extends the original 12 s grant.
const EXIT_LIMIT: Duration = Duration::from_millis(4500);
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
#[derive(Clone, Copy, PartialEq, Eq)]
enum ExitPhase {
    Active,
    Exit,
    Closing,
    Absent,
}
#[derive(Clone, Copy)]
struct ExitPermit {
    attempt: u64,
    session: u64,
    deadline: Instant,
    phase: ExitPhase,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Clearance {
    attempt: u64,
    session: u64,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    top_dip: Option<[f64; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    owner_dip: Option<[f64; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dpi: Option<f64>,
    valid_for_ms: u64,
}
impl LeanGeometry {
    // Full straight segment, not an overlap/contact claim. Outside-owner coordinates remain local DIP.
    fn clearance_top(self) -> Option<([f64; 3], [f64; 2], f64)> {
        let [l, t, r, b] = self.bubble.map(f64::from);
        let [x, y, w, h] = self.owner.map(f64::from);
        let u = self.dpi;
        if !u.is_finite() || u <= 0. || r <= l || b <= t || w <= x || h <= y || b - t <= r - l {
            return None;
        }
        let lo = (l - x) / u + 31.;
        let hi = (r - x) / u - 31.;
        (hi - lo >= 16.).then_some(([lo, hi, (t - y) / u], [(w - x) / u, (h - y) / u], u * 96.))
    }
}
struct Lean {
    session: u64,
    version: u64,
    geometry: LeanGeometry,
    started: Instant,
    expires: Instant,
    last: Instant,
    active: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LeanSnapshot {
    attempt: u64,
    session: u64,
    version: u64,
    generation: u64,
    viewport_width_dip: f64,
    viewport_height_dip: f64,
    dpi: f64,
    top_dip: [f64; 3],
    observed_ms: u64,
    valid_for_ms: u64,
    hard_remaining_ms: u64,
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
    #[cfg(feature = "desktop-tauri")]
    owner_binding: Option<isize>,
    #[cfg(feature = "desktop-tauri")]
    witnessed_bubble_destroyed: bool,
    version: u64,
    lease: Option<Lease>,
    lean: Option<Lean>,
    clearance: Option<ExitPermit>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    lean_snapshot: Option<LeanSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bubble_absent: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    destroyed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    clearance: Option<Clearance>,
}

impl Consent {
    fn invalidate(&mut self) {
        self.version += 1;
        self.lease = None;
        self.lean = None;
        self.clearance = None;
    }
    fn retreat_lean(&mut self, now: Instant) {
        self.lean = None;
        if let Some(c) = self.clearance.as_mut() {
            if c.phase == ExitPhase::Active {
                c.phase = ExitPhase::Exit;
                c.deadline = c.deadline.min(now + EXIT_LIMIT);
            }
        }
    }
    // Explicit close distinguishes native actual destruction from a missing geometry sample.
    fn close(&mut self, now: Instant, allowed: bool) {
        self.sweep(now, allowed);
        self.retreat_lean(now);
        let c = self.clearance.filter(|c| {
            c.phase == ExitPhase::Exit
                && self
                    .lease
                    .as_ref()
                    .is_some_and(|l| l.id == c.session && now < l.deadline)
        });
        self.invalidate();
        self.expanded = false;
        self.clearance = c.map(|mut c| {
            c.phase = ExitPhase::Closing;
            c
        });
    }
    fn destroyed(&mut self, now: Instant) {
        let c = self
            .clearance
            .filter(|c| c.phase == ExitPhase::Closing && now < c.deadline);
        self.invalidate();
        self.expanded = false;
        self.clearance = c.map(|mut c| {
            c.phase = ExitPhase::Absent;
            c
        });
    }
    fn clear_readable(&self, attempt: u64, now: Instant, allowed: bool) -> bool {
        allowed
            && self.clearance.is_some_and(|c| {
                c.attempt == attempt
                    && now < c.deadline
                    && c.phase == ExitPhase::Exit
                    && self.expanded
                    && self.lease.as_ref().is_some_and(|l| {
                        l.id == c.session
                            && now < l.deadline
                            && l.latest.as_ref().is_some_and(|e| {
                                now >= e.last && now.duration_since(e.last) < FRESH
                            })
                    })
            })
    }
    fn clearance_view(
        &self,
        attempt: u64,
        now: Instant,
        allowed: bool,
        scene: Option<LeanGeometry>,
        confirmed_destroyed: bool,
    ) -> Clearance {
        let mut v = Clearance {
            attempt,
            session: 0,
            state: "unknown",
            top_dip: None,
            owner_dip: None,
            dpi: None,
            valid_for_ms: 0,
        };
        let Some(c) = self
            .clearance
            .filter(|c| c.attempt == attempt && now < c.deadline && allowed)
        else {
            return v;
        };
        v.session = c.session;
        if c.phase == ExitPhase::Absent && confirmed_destroyed && self.lease.is_none() {
            v.state = "absent";
            v.valid_for_ms = c
                .deadline
                .saturating_duration_since(now)
                .min(FRESH)
                .as_millis() as u64;
            return v;
        }
        if self.clear_readable(attempt, now, allowed) {
            if let Some((top, owner, dpi)) = scene.and_then(LeanGeometry::clearance_top) {
                v.state = "present";
                v.top_dip = Some(top);
                v.owner_dip = Some(owner);
                v.dpi = Some(dpi);
                let latest = self.lease.as_ref().unwrap().latest.as_ref().unwrap().last;
                v.valid_for_ms = c
                    .deadline
                    .min(latest + FRESH)
                    .min(now + FRESH)
                    .saturating_duration_since(now)
                    .as_millis() as u64;
            }
        }
        v
    }
    fn end_clearance(&mut self, attempt: u64) {
        if self
            .clearance
            .is_some_and(|c| c.attempt == attempt && c.phase != ExitPhase::Active)
        {
            self.clearance = None;
        }
    }
    fn view_mode(&mut self, expanded: bool) {
        if self.expanded != expanded {
            self.invalidate();
            self.expanded = expanded;
        }
    }
    fn sweep(&mut self, now: Instant, allowed: bool) {
        if self
            .lean
            .as_ref()
            .is_some_and(|p| now >= p.expires || now.saturating_duration_since(p.last) >= FRESH)
        {
            self.retreat_lean(now);
        }
        if self
            .clearance
            .is_some_and(|c| !allowed || now >= c.deadline)
        {
            self.clearance = None;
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
                self.clearance = None;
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
            lean_snapshot: None,
            bubble_absent: None,
            destroyed: None,
            clearance: None,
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
        if self.lean.is_some()
            || !self.lean_allowed(id, version, now)
            || self
                .lease
                .as_ref()
                .and_then(|l| l.latest.as_ref())
                .is_none_or(|e| e.rect != g.bubble)
            || g.top().is_none()
        {
            return false;
        }
        let Some(generation) = self.version.checked_add(1) else {
            return false;
        };
        self.clearance = None;
        self.version = generation; // old click IPC cannot create a new attempt
        let deadline = self.lease.as_ref().unwrap().deadline;
        self.lean = Some(Lean {
            session: id,
            version: generation,
            geometry: g,
            started: now,
            expires: (now + LEAN_LIMIT).min(deadline),
            last: now,
            active: false,
        });
        true
    }
    fn lean_readable(&self, attempt: Option<u64>, now: Instant) -> bool {
        self.lean.as_ref().is_some_and(|l| {
            l.active == attempt.is_some()
                && attempt.is_none_or(|a| a == l.version)
                && now < l.expires
                && now >= l.last
                && now.duration_since(l.last) < FRESH
                && self.lean_allowed(l.session, l.version, now)
        })
    }
    fn observe_lean(
        &mut self,
        attempt: Option<u64>,
        now: Instant,
        geometry: Option<LeanGeometry>,
    ) -> Option<LeanSnapshot> {
        // A stale end/read or repeated begin must not clear a newer active attempt.
        let l = self.lean.as_ref()?;
        if l.active != attempt.is_some() || attempt.is_some_and(|a| a != l.version) {
            return None;
        }
        if !self.lean_readable(attempt, now) || geometry != Some(l.geometry) {
            self.retreat_lean(now);
            return None;
        }
        let l = self.lean.as_mut()?;
        let g = geometry?;
        let top = g.top()?;
        if !l.active {
            self.clearance = Some(ExitPermit {
                attempt: l.version,
                session: l.session,
                deadline: l.expires,
                phase: ExitPhase::Active,
            });
        }
        l.active = true;
        l.last = now;
        let deadline = self.lease.as_ref()?.deadline;
        let fresh_lease = self.lease.as_ref()?.latest.as_ref()?.last + FRESH;
        let valid_for = (now + FRESH)
            .min(l.expires)
            .min(deadline)
            .min(fresh_lease)
            .saturating_duration_since(now);
        Some(LeanSnapshot {
            attempt: l.version,
            session: l.session,
            version: l.version,
            generation: l.version,
            viewport_width_dip: (f64::from(g.owner[2]) - f64::from(g.owner[0])) / g.dpi,
            viewport_height_dip: (f64::from(g.owner[3]) - f64::from(g.owner[1])) / g.dpi,
            dpi: g.dpi * 96.,
            top_dip: top,
            observed_ms: now.duration_since(l.started).as_millis() as u64,
            valid_for_ms: valid_for.as_millis() as u64,
            hard_remaining_ms: l
                .expires
                .min(deadline)
                .saturating_duration_since(now)
                .as_millis() as u64,
        })
    }
    fn end_lean(&mut self, attempt: u64) {
        if self
            .lean
            .as_ref()
            .is_some_and(|l| l.version == attempt && l.active)
        {
            self.retreat_lean(Instant::now());
        }
    }
    #[cfg(test)]
    fn take_lean(&mut self, now: Instant, geometry: Option<LeanGeometry>) -> Option<[f64; 3]> {
        self.observe_lean(None, now, geometry).map(|v| v.top_dip)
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
        self.clearance = None;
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
        } else if self.clearance.is_some_and(|c| c.session == id) {
            self.clearance = None;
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
                    if let Some(c) = self.clearance.as_mut() {
                        if c.phase == ExitPhase::Active {
                            c.phase = ExitPhase::Exit;
                            c.deadline = c.deadline.min(now + EXIT_LIMIT);
                        }
                    }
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
                self.clearance = None;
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
#[serde(rename_all = "snake_case")]
pub(crate) enum LeanPlacement {
    Center,
    Raised,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Request {
    Allow {
        version: u64,
    },
    Stop {
        session: u64,
    },
    Sample {
        session: u64,
    },
    Lean {
        session: u64,
        version: u64,
    },
    TakeLean,
    SampleLean {
        attempt: u64,
    },
    EndLean {
        attempt: u64,
    },
    SampleClearance {
        attempt: u64,
    },
    EndClearance {
        attempt: u64,
    },
    // Fixed private-host geometry control, no caller-supplied position/HWND.
    VerifyBubbleAbsent,
    LeanFixture {
        shift: bool,
        placement: Option<LeanPlacement>,
    },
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
    fn clearance_only_after_exit_with_fresh_original_grant_and_new_geometry() {
        let (mut s, g, id, t) = stationary();
        assert!(s.arm_lean(id, s.version, t, g));
        let a = s.observe_lean(None, t, Some(g)).unwrap().attempt;
        assert!(!s.clear_readable(a, t, true));
        s.retreat_lean(t);
        let shifted = LeanGeometry {
            bubble: [-300, 490, 270, 1210],
            ..g
        };
        let tick = t + Duration::from_millis(50);
        s.sample(id, tick, true, || Some(shifted.bubble)).unwrap();
        let c = s.clearance_view(a, tick, true, Some(shifted), false);
        assert_eq!(c.state, "present");
        assert!(c.top_dip.unwrap()[0] > 420.);
        assert!(!s.clear_readable(a, tick, false));
        assert_eq!(
            s.clearance_view(a, tick, true, None, false).state,
            "unknown"
        );
        assert!(s.observe_lean(Some(a), tick, Some(g)).is_none());
        s.end(id);
        assert!(!s.clear_readable(a, tick, true));
        assert_eq!(
            s.clearance_view(a, tick, true, Some(shifted), false).state,
            "unknown"
        );
    }
    #[test]
    fn clearance_close_requires_tied_destroy_and_no_rebind() {
        let (mut s, g, id, t) = stationary();
        assert!(s.arm_lean(id, s.version, t, g));
        let a = s.observe_lean(None, t, Some(g)).unwrap().attempt;
        s.close(t, true);
        assert_eq!(s.clearance_view(a, t, true, None, true).state, "unknown");
        s.destroyed(t);
        assert_eq!(s.clearance_view(a, t, true, None, true).state, "absent");
        assert_eq!(s.clearance_view(a, t, false, None, true).state, "unknown");
        assert_eq!(
            s.clearance_view(a, t + EXIT_LIMIT, true, None, true).state,
            "unknown"
        );
        s.invalidate();
        assert_eq!(s.clearance_view(a, t, true, None, true).state, "unknown");
    }
    #[test]
    fn clearance_old_attempt_cannot_query_or_end_new() {
        let (mut s, g, id, t) = stationary();
        assert!(s.arm_lean(id, s.version, t, g));
        let a = s.observe_lean(None, t, Some(g)).unwrap().attempt;
        s.retreat_lean(t);
        assert!(s.arm_lean(id, s.version, t, g));
        let b = s.observe_lean(None, t, Some(g)).unwrap().attempt;
        s.retreat_lean(t);
        s.end_clearance(a);
        assert!(!s.clear_readable(a, t, true));
        assert!(s.clear_readable(b, t, true));
        assert!(!s.clear_readable(b, t + EXIT_LIMIT, true));
        s.end_clearance(b);
        assert!(!s.clear_readable(b, t, true));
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
        let a = s.version;
        assert!(s.observe_lean(Some(a), t, Some(g)).is_some());
        s.end_lean(a);
    }
    #[test]
    fn active_requires_fresh_native_reads_and_stale_end_is_inert() {
        let (mut s, g, id, t) = stationary();
        assert!(s.arm_lean(id, s.version, t, g));
        let a = s.observe_lean(None, t, Some(g)).unwrap();
        assert_eq!(a.viewport_width_dip, 420.);
        assert_eq!(a.viewport_height_dip, 520.);
        assert_eq!(a.dpi, 144.);
        assert!(s.observe_lean(None, t, Some(g)).is_none());
        s.end_lean(a.attempt - 1);
        let tick = t + Duration::from_millis(100);
        s.sample(id, tick, true, || Some(g.bubble)).unwrap();
        let b = s.observe_lean(Some(a.attempt), tick, Some(g)).unwrap();
        assert_eq!(b.observed_ms, 100);
        assert_eq!(b.attempt, a.attempt);
        assert!(!s.arm_lean(id, s.version, tick, g));
        let late = tick + FRESH;
        s.sample(id, late, true, || Some(g.bubble)).unwrap();
        assert!(s.observe_lean(Some(a.attempt), late, Some(g)).is_none());
        for n in [100, 200, 300, 400, 500] {
            s.sample(id, late + Duration::from_millis(n), true, || Some(g.bubble))
                .unwrap();
        }
        let next = late + STILL;
        assert!(s.arm_lean(id, s.version, next, g));
        let c = s.observe_lean(None, next, Some(g)).unwrap();
        assert!(c.attempt > a.attempt);
        s.end_lean(a.attempt);
        assert!(s.observe_lean(Some(a.attempt), next, Some(g)).is_none());
        assert!(s.observe_lean(Some(c.attempt), next, Some(g)).is_some());
        let mut moved = g;
        moved.owner[0] += 1;
        assert!(s.observe_lean(Some(c.attempt), next, Some(moved)).is_none());
        assert!(s.observe_lean(Some(c.attempt), next, Some(g)).is_none());
    }
    #[test]
    fn active_hard_deadline_cannot_be_extended_by_samples() {
        let (mut s, g, id, t) = stationary();
        assert!(s.arm_lean(id, s.version, t, g));
        let a = s.observe_lean(None, t, Some(g)).unwrap();
        for k in 1..120 {
            let tick = t + Duration::from_millis(k * 100);
            s.sample(id, tick, true, || Some(g.bubble)).unwrap();
            let v = s.observe_lean(Some(a.attempt), tick, Some(g)).unwrap();
            assert_eq!(v.hard_remaining_ms, 12000 - k * 100);
        }
        let hard = t + LEAN_LIMIT;
        s.sample(id, hard, true, || Some(g.bubble)).unwrap();
        assert!(s.observe_lean(Some(a.attempt), hard, Some(g)).is_none());
        assert!(s.take_lean(hard, Some(g)).is_none());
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
