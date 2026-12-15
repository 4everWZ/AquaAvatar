//! Every pet shares one UI-thread cursor sampler. No hook, capture, key states,
//! window titles or pointer history. Only the latest relative position is kept
//! for deduplication and is discarded as soon as a target becomes inactive.
use super::{id_of, AppHandle, Host, Manager, Result, WebviewWindow, LIMIT};
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering::Relaxed},
    Mutex,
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

pub struct Interaction {
    enabled: AtomicBool,
    paused: AtomicU8,
    editing: AtomicU8,
    hidden: AtomicU8,
    probe_ticks: AtomicU32,
    timer: AtomicBool,
    last: Mutex<[Option<(f64, f64)>; LIMIT]>,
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
}

fn relative(p: POINT, r: RECT) -> Option<(f64, f64)> {
    let (w, h) = ((r.right - r.left) as f64, (r.bottom - r.top) as f64);
    (w > 0. && h > 0.).then(|| {
        (
            (p.x as f64 - r.left as f64) / w,
            (p.y as f64 - r.top as f64) / h,
        )
    })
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
    // SetTimer must run on the HWND owner thread. The async ready handler
    // may be running on a worker when the first pet becomes visible.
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
    // SAFETY: the first pet owns this timer, including when it is hidden but
    // another pet is visible. Its subclass removes the timer on destruction.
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

// A verification host accepts only synthetic samples from its own Rust probe.
// No command exposes this argument to a WebView.
pub fn sample(app: &AppHandle, synthetic: Option<POINT>) -> Result {
    if app.state::<Host>().verify != synthetic.is_some() {
        return Err("unexpected input source".into());
    }
    let active = targets(app);
    if active.is_empty() {
        return Ok(());
    }
    // SAFETY: GetCursorPos writes one POINT, GetWindowRect writes one RECT.
    // Neither call injects input or needs foreground activation.
    let point = synthetic.or_else(|| {
        let mut point = POINT::default();
        (unsafe { GetCursorPos(&mut point) } != 0).then_some(point)
    });
    for (id, win, hwnd) in active {
        let mut rect = RECT::default();
        let relative_point = point.and_then(|p| {
            if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 {
                return None;
            }
            relative(p, rect)
        });
        send(&win, id, relative_point);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn outside_windows_and_negative_origins_are_preserved() {
        let r = RECT {
            left: -800,
            top: -100,
            right: -400,
            bottom: 100,
        };
        assert_eq!(relative(POINT { x: -900, y: 150 }, r), Some((-0.25, 1.25)));
        assert_eq!(relative(POINT { x: -600, y: 0 }, r), Some((0.5, 0.5)));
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
