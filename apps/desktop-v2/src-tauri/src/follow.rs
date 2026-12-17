//! Every pet shares one UI-thread cursor sampler. No hook, capture, key states,
//! window titles or pointer history. Only the latest relative position is kept
//! for deduplication and is discarded as soon as a target becomes inactive.
use super::{id_of, AppHandle, Host, Manager, Result, WebviewWindow, LIMIT};
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering::Relaxed},
        Mutex,
    },
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT},
    UI::WindowsAndMessaging::{
        GetCursorPos, GetWindowRect, IsIconic, IsWindowVisible, KillTimer, SetTimer,
    },
};

pub const TIMER: usize = 0x41515541;
pub const LOCKED: u8 = 1;
pub const DISCONNECTED: u8 = 2;
pub const SLEEP: u8 = 4;
pub const UNAVAILABLE: u8 = 8;
const MAX_PROXIMITY_DIP: f64 = 500.0;
const IDLE_RECENTER: Duration = Duration::from_secs(2);

pub struct Interaction {
    enabled: AtomicBool,
    paused: AtomicU8,
    editing: AtomicU8,
    hidden: AtomicU8,
    probe_ticks: AtomicU32,
    timer: AtomicBool,
    last: Mutex<[Option<(f64, f64)>; LIMIT]>,
    cursor: Mutex<Option<(i32, i32, Instant)>>,
}

impl Default for Interaction {
    fn default() -> Self {
        Self {
            enabled: AtomicBool::new(true),
            paused: AtomicU8::new(0),
            editing: AtomicU8::new(0),
            hidden: AtomicU8::new(0),
            probe_ticks: AtomicU32::new(0),
            timer: AtomicBool::new(false),
            last: Mutex::default(),
            cursor: Mutex::default(),
        }
    }
}

impl Interaction {
    pub fn editing(&self, id: usize) -> bool {
        self.editing.load(Relaxed) & (1 << id) != 0
    }
    pub fn any_editor(&self) -> bool {
        self.editing.load(Relaxed) != 0
    }
    pub fn set_editor(&self, id: usize, edit: bool) {
        if edit {
            self.editing.fetch_or(1 << id, Relaxed);
        } else {
            self.editing.fetch_and(!(1 << id), Relaxed);
        }
    }
    pub fn enabled(&self) -> bool {
        self.enabled.load(Relaxed)
    }
    pub fn set_enabled(&self, on: bool) {
        self.enabled.store(on, Relaxed);
    }
    pub fn set_hidden(&self, id: usize, hidden: bool) {
        if hidden {
            self.hidden.fetch_or(1 << id, Relaxed);
        } else {
            self.hidden.fetch_and(!(1 << id), Relaxed);
        }
    }
    pub fn probe_ticks(&self) -> u32 {
        self.probe_ticks.load(Relaxed)
    }
    pub fn blocked(&self) -> bool {
        self.paused.load(Relaxed) & !UNAVAILABLE != 0
    }
    fn accepts(&self, id: usize) -> bool {
        self.enabled()
            && self.paused.load(Relaxed) == 0
            && !self.editing(id)
            && self.hidden.load(Relaxed) & (1 << id) == 0
    }
    fn changed(&self, id: usize, point: Option<(f64, f64)>) -> bool {
        let Ok(mut last) = self.last.lock() else {
            return false;
        };
        if last[id - 1] == point {
            return false;
        }
        last[id - 1] = point;
        true
    }
    fn cursor_active(&self, point: POINT, now: Instant) -> bool {
        let Ok(mut guard) = self.cursor.lock() else {
            return true;
        };
        match *guard {
            Some((x, y, since)) if x == point.x && y == point.y => now.duration_since(since) < IDLE_RECENTER,
            _ => {
                *guard = Some((point.x, point.y, now));
                true
            }
        }
    }
}

fn dip_distance(p: POINT, r: RECT, scale_factor: f64) -> f64 {
    let dx = (r.left - p.x).max(0).max(p.x - r.right) as f64;
    let dy = (r.top - p.y).max(0).max(p.y - r.bottom) as f64;
    let unit = if scale_factor > 0. { scale_factor } else { 1. };
    (dx * dx + dy * dy).sqrt() / unit
}

fn relative(p: POINT, r: RECT, scale_factor: f64) -> Option<(f64, f64)> {
    let (w, h) = ((r.right - r.left) as f64, (r.bottom - r.top) as f64);
    if w <= 0. || h <= 0. || dip_distance(p, r, scale_factor) > MAX_PROXIMITY_DIP {
        return None;
    }
    Some(((p.x as f64 - r.left as f64) / w, (p.y as f64 - r.top as f64) / h))
}

fn send(win: &WebviewWindow, id: usize, point: Option<(f64, f64)>) {
    if !win.state::<Host>().interaction.changed(id, point) {
        return;
    }
    let data = point.map_or_else(|| "null".to_owned(), |(x, y)| format!("{{x:{x},y:{y}}}"));
    let _ = win.eval(format!(
        "window.dispatchEvent(new CustomEvent('aqua:look',{{detail:{data}}}))"
    ));
}

fn targets(app: &AppHandle) -> Vec<(usize, WebviewWindow, HWND)> {
    let host = app.state::<Host>();
    let mut active = vec![];
    for (label, win) in app.webview_windows() {
        let Ok(id) = id_of(&label, "pet") else {
            continue;
        };
        if host.interaction.accepts(id) && host.is_ready(&label) {
            if let Ok(handle) = win.hwnd() {
                let hwnd = handle.0 as HWND;
                // SAFETY: these predicates only query our own top-level window.
                if unsafe { IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0 } {
                    active.push((id, win, hwnd));
                    continue;
                }
            }
        }
        send(&win, id, None);
    }
    active
}

pub fn reconcile(app: &AppHandle) {
    if app.state::<Host>().verify {
        let _ = targets(app);
    }
    let owner = app.clone();
    let _ = app.run_on_main_thread(move || update_timer(&owner));
}

fn update_timer(app: &AppHandle) {
    let host = app.state::<Host>();
    let _ = targets(app);
    let active = (1..=host.count)
        .any(|id| host.interaction.accepts(id) && host.is_ready(&format!("pet-{id}")));
    if active == host.interaction.timer.load(Relaxed) {
        return;
    }
    let Ok(hwnd) = app
        .get_webview_window("pet-1")
        .ok_or(())
        .and_then(|w| w.hwnd().map_err(|_| ()))
    else {
        return;
    };
    let running = unsafe {
        if active {
            SetTimer(hwnd.0 as HWND, TIMER, 34, None) != 0
        } else {
            KillTimer(hwnd.0 as HWND, TIMER);
            false
        }
    };
    host.interaction.timer.store(running, Relaxed);
}

pub fn tick(app: &AppHandle) {
    let host = app.state::<Host>();
    if host.verify {
        host.interaction.probe_ticks.fetch_add(1, Relaxed);
    } else {
        let _ = sample(app, None);
    }
}

pub fn set_pause(app: &AppHandle, reason: u8, on: bool) {
    let host = app.state::<Host>();
    let mask = &host.interaction.paused;
    if on {
        mask.fetch_or(reason, Relaxed);
        if host.interaction.blocked() {
            super::voice::revoke(app);
        }
    } else {
        mask.fetch_and(!reason, Relaxed);
    }
    reconcile(app);
}

pub fn toggle(app: &AppHandle) {
    app.state::<Host>()
        .interaction
        .enabled
        .fetch_xor(true, Relaxed);
    reconcile(app);
}

pub fn sample(app: &AppHandle, synthetic: Option<POINT>) -> Result {
    let host = app.state::<Host>();
    if host.verify != synthetic.is_some() {
        return Err("unexpected input source".into());
    }
    let active = targets(app);
    if active.is_empty() {
        return Ok(());
    }
    let now = Instant::now();
    let point = match synthetic {
        Some(p) => Some(p),
        None => {
            let mut p = POINT::default();
            if unsafe { GetCursorPos(&mut p) } != 0 && host.interaction.cursor_active(p, now) {
                Some(p)
            } else {
                None
            }
        }
    };
    for (id, win, hwnd) in active {
        let mut rect = RECT::default();
        let scale = win.scale_factor().unwrap_or(1.0);
        let relative_point = point.and_then(|p| {
            if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 {
                return None;
            }
            relative(p, rect, scale)
        });
        send(&win, id, relative_point);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proximity_gate_drops_far_outside_and_preserves_near_outside() {
        let r = RECT { left: -800, top: -100, right: -400, bottom: 100 };
        assert_eq!(relative(POINT { x: -900, y: 150 }, r, 1.0), Some((-0.25, 1.25)));
        assert_eq!(relative(POINT { x: -600, y: 0 }, r, 1.0), Some((0.5, 0.5)));
        // 501 DIP away from right edge (-400 + 501 = 101)
        assert_eq!(relative(POINT { x: 101, y: 0 }, r, 1.0), None);
        // On 2x HiDPI, 600 physical px = 300 DIP <= 500 -> accepted
        assert!(relative(POINT { x: 200, y: 0 }, r, 2.0).is_some());
    }

    #[test]
    fn idle_cursor_recenters_after_two_seconds() {
        let s = Interaction::default();
        let t0 = Instant::now();
        let p = POINT { x: 100, y: 200 };
        assert!(s.cursor_active(p, t0));
        assert!(s.cursor_active(p, t0 + Duration::from_millis(1900)));
        assert!(!s.cursor_active(p, t0 + Duration::from_secs(2)));
        assert!(s.cursor_active(POINT { x: 101, y: 200 }, t0 + Duration::from_secs(3)));
    }

    #[test]
    fn blocked_sources_and_independent_editors() {
        let s = Interaction::default();
        s.set_editor(1, true);
        assert!(!s.accepts(1) && s.accepts(2));
        s.paused.store(LOCKED | SLEEP, Relaxed);
        s.set_editor(1, false);
        assert!(!s.accepts(1) && !s.accepts(2));
        s.paused.fetch_and(!SLEEP, Relaxed);
        assert!(!s.accepts(1));
        s.paused.store(0, Relaxed);
        assert!(s.accepts(1));
        s.set_hidden(1, true);
        assert!(!s.accepts(1) && s.accepts(2));
        s.set_hidden(1, false);
        s.enabled.store(false, Relaxed);
        assert!(!s.accepts(1));
    }

    #[test]
    fn only_changed_positions_are_delivered() {
        let s = Interaction::default();
        let p = Some((2., -3.));
        assert!(!s.changed(1, None));
        assert!(s.changed(1, p));
        assert!(!s.changed(1, p));
        assert!(s.changed(2, p));
        assert!(s.changed(1, None));
        assert!(!s.changed(1, None));
        assert!(s.changed(1, p));
    }
}
