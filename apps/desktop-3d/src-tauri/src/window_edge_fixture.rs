//! Single, bounded source for the opt-in hidden Windows integration check. No everyday
//! window source or selector is registered; no HWND/path/process is accepted from JS.
use super::{desktop, DesktopHostState};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Window};

pub(crate) fn enabled() -> bool {
    cfg!(all(debug_assertions, windows))
        && (std::env::args().any(|arg| arg == "--verify-window-edge") || choices())
}

pub(crate) fn live_choices() -> bool {
    cfg!(all(debug_assertions, windows))
        && std::env::args().any(|a| a == "--verify-window-edge-decisions-live")
}
pub(crate) fn timing_choices() -> bool {
    cfg!(all(debug_assertions, windows))
        && std::env::args().any(|s| s == "--verify-window-edge-decisions-timing")
}
#[cfg(debug_assertions)]
pub(crate) fn timing_chat() -> super::Chat {
    use aqua_companion::chat::{
        Backend, ChatDoneMeta, ChatRequest, CompactTurn, Failure, ProbeMeta,
    };
    use std::sync::atomic::AtomicUsize;
    // Known response latency is an integration control, not a model result.
    struct Timing(AtomicUsize);
    impl Backend for Timing {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
            Ok(Default::default())
        }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> {
            Err(Failure::Reply("not available"))
        }
        fn run(
            &self,
            _: &ChatRequest,
            c: &AtomicBool,
            emit: &mut dyn FnMut(&str),
        ) -> Result<ChatDoneMeta, Failure> {
            let (ms, answer) = match self.0.fetch_add(1, Ordering::AcqRel) {
                0 => (40, "glance"),
                1 => (40, "ignore"),
                2 => (1150, "glance"),
                3 | 4 => (550, "glance"),
                _ => return Err(Failure::Reply("unexpected fixture review")),
            };
            let until = Instant::now() + Duration::from_millis(ms);
            while Instant::now() < until {
                if c.load(Ordering::Acquire) {
                    return Err(Failure::Reply("revoked"));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            emit(&format!(r#"{{"action":"{answer}"}}"#));
            Ok(Default::default())
        }
    }
    super::Chat::new(
        Some(Arc::new(Timing(AtomicUsize::new(0)))),
        super::ChatStore::in_memory(),
        true,
        Arc::new(|_, _| {}),
    )
}

pub(crate) fn paired_contact() -> bool {
    choices() && !timing_choices() && std::env::args().any(|a| a == "--with-window-contact")
}

pub(crate) fn choices() -> bool {
    cfg!(all(debug_assertions, windows))
        && (live_choices()
            || timing_choices()
            || std::env::args().any(|a| a == "--verify-window-edge-decisions"))
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Op {
    OpenFar,
    OpenNear,
    OpenSelf,
    Sample,
    Far,
    Near,
    SelfNear,
    Cover,
    Uncover,
    Minimize,
    Close,
}

struct Owned {
    id: u64,
    started: Instant,
    visibility: Option<(Instant, [bool; 4])>,
    last_review: u64,
    review: Option<Arc<AtomicBool>>,
    child: Child,
    input: ChildStdin,
    output: mpsc::Receiver<Result<Value, ()>>,
}
impl Drop for Owned {
    fn drop(&mut self) {
        if let Some(cancel) = self.review.take() {
            cancel.store(true, Ordering::Release);
        }
        let _ = writeln!(self.input, "close");
        for _ in 0..12 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Owned {
    fn new(id: u64, mode: &str, extent: [u32; 2]) -> Result<Self, String> {
        if extent.iter().any(|x| !(1..=1000).contains(x)) {
            return Err("Invalid rendered body extent.".into());
        }
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/owned_window_encounter.py");
        // The launch switch is debug-only. -I isolates the fixed project fixture from user
        // site modules. No free-form command, filename, desktop name or external HWND is accepted.
        let mut child = Command::new("python")
            .args(["-I", "-B", "-u"])
            .arg(file)
            .args([
                "--serve",
                mode,
                &extent[0].to_string(),
                &extent[1].to_string(),
            ])
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Cannot launch owned HWND check: {e}"))?;
        let input = child.stdin.take().expect("piped stdin");
        let out = child.stdout.take().expect("piped stdout");
        let (tx, output) = mpsc::sync_channel(2);
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines() {
                let value = line
                    .ok()
                    .filter(|s| s.len() <= 2048)
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .ok_or(());
                if tx.send(value).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            id,
            started: Instant::now(),
            visibility: None,
            last_review: 0,
            review: None,
            child,
            input,
            output,
        })
    }
    fn read(&self) -> Result<Value, String> {
        self.output
            .recv_timeout(Duration::from_millis(1800))
            .ok()
            .and_then(Result::ok)
            .ok_or_else(|| "Owned HWND source unavailable.".into())
    }
}
#[derive(Default)]
struct Slots {
    next: u64,
    active: Option<Owned>,
}
fn slots() -> &'static Mutex<Slots> {
    static SLOTS: OnceLock<Mutex<Slots>> = OnceLock::new();
    SLOTS.get_or_init(|| Mutex::new(Slots::default()))
}

pub(crate) fn revoke(app: &AppHandle) {
    if !enabled() {
        return;
    }
    let owned = slots().lock().ok().and_then(|mut s| s.active.take());
    if let Some(owner) = owned {
        let _ = app.emit_to("main", "aqua:owned-edge-revoked", owner.id);
        drop(owner);
    }
}

#[tauri::command]
pub(crate) async fn verify_edge_fixture(
    app: AppHandle,
    window: Window,
    op: Op,
    token: Option<u64>,
    extent: Option<[u32; 2]>,
) -> Result<Value, String> {
    if !enabled() || window.label() != "main" {
        return Err("No owned window source is available.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut s = slots().lock().map_err(|_| "Window source unavailable.")?;
        if matches!(op, Op::Close) {
            if token.is_some() && s.active.as_ref().map(|o| o.id) == token {
                s.active.take();
            }
            return Ok(json!({"closed":true}));
        }
        if !desktop::edge_allowed(&app.state::<DesktopHostState>()) {
            s.active.take();
            return Err("Window attention permission has been revoked.".into());
        }
        let fresh = match op {
            Op::OpenFar => Some("far"),
            Op::OpenNear => Some("near"),
            Op::OpenSelf => Some("self"),
            _ => None,
        };
        if let Some(mode) = fresh {
            if token.is_some() {
                return Err("A new source cannot reuse an old token.".into());
            }
            if s.active
                .as_ref()
                .is_some_and(|owner| owner.started.elapsed() >= Duration::from_secs(8))
            {
                s.active.take();
            }
            if s.active.is_some() {
                return Err("Another owned source is still open.".into());
            }
            s.next += 1;
            s.active = Some(Owned::new(
                s.next,
                mode,
                extent.ok_or("Missing rendered silhouette extent.")?,
            )?);
        }
        let owner = s.active.as_mut().ok_or("No active owned window source.")?;
        if fresh.is_none() && (token != Some(owner.id) || extent.is_some()) {
            return Err("Stale window source token.".into());
        }
        if owner.started.elapsed() > Duration::from_secs(8) {
            s.active.take();
            return Err("Window source expired.".into());
        }
        if fresh.is_none() {
            let cmd = match op {
                Op::Sample => "sample",
                Op::Far => "far",
                Op::Near => "near",
                Op::SelfNear => "self_near",
                Op::Cover => "cover",
                Op::Uncover => "uncover",
                Op::Minimize => "minimize",
                _ => unreachable!(),
            };
            if writeln!(owner.input, "{cmd}").is_err() {
                s.active.take();
                return Err("Owned window input closed.".into());
            }
        }
        let result = owner.read().map(|sample| {
            let eligible = sample["eligible"].as_bool() == Some(true);
            let visible = ["left", "right", "top", "bottom"]
                .map(|side| eligible && sample["visible"][side].as_bool() == Some(true));
            owner.visibility = Some((Instant::now(), visible));
            json!({"token":owner.id,"sample":sample})
        });
        if result.is_err() || !desktop::edge_allowed(&app.state::<DesktopHostState>()) {
            s.active.take();
            return Err("Owned window sample no longer permitted.".into());
        }
        result
    })
    .await
    .map_err(|_| "Owned window worker unavailable.".to_owned())?
}

// The semantic review has no motor, file, speech or navigation permissions. It sees
// an opaque current source, one edge, and the Life revision, never screen geometry.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum EdgeSide {
    Left,
    Right,
    Top,
    Bottom,
}
impl EdgeSide {
    fn index(&self) -> usize {
        match self {
            Self::Left => 0,
            Self::Right => 1,
            Self::Top => 2,
            Self::Bottom => 3,
        }
    }
}
#[tauri::command]
pub(crate) async fn review_window_encounter(
    app: AppHandle,
    window: Window,
    token: u64,
    encounter: u64,
    side: EdgeSide,
    revision: u64,
) -> Result<Value, String> {
    if !choices() || window.label() != "main" {
        return Err("Window attention review is unavailable.".into());
    }
    tauri::async_runtime::spawn_blocking(move||{
        let state=app.state::<DesktopHostState>();
        if !desktop::edge_allowed(&state){return Err("Window observation is paused.".to_owned());}
        let epoch=state.decision_epoch.load(Ordering::Acquire);
        let (cancel,remaining)={
            let mut all=slots().lock().map_err(|_|"Source unavailable.")?;
            let o=all.active.as_mut().filter(|o|o.id==token&&o.started.elapsed()<Duration::from_secs(8)).ok_or("No current source.")?;
            if encounter<=o.last_review||o.review.is_some()||!o.visibility.is_some_and(|(time,mask)|time.elapsed()<Duration::from_millis(250)&&mask[side.index()]){
                return Err("No fresh, unspent edge observation.".into());
            }
            o.last_review=encounter;
            let cancel=Arc::new(AtomicBool::new(false));o.review=Some(cancel.clone());
            (cancel,Duration::from_secs(8).saturating_sub(o.started.elapsed()))
        };
        let (done,watch)=mpsc::channel::<()>();let timeout=cancel.clone();
        std::thread::spawn(move||{if watch.recv_timeout(remaining).is_err(){timeout.store(true,Ordering::Release);}});
        let start=Instant::now();
        #[cfg(debug_assertions)]
        let (answer,age)=if paired_contact(){state.chat.consider_window_edge_contact(1,revision,&cancel)}
            else{(state.chat.consider_window_edge(1,revision,&cancel),None)};
        #[cfg(not(debug_assertions))]
        let (answer,age)=(state.chat.consider_window_edge(1,revision,&cancel),None::<u64>);
        let elapsed=start.elapsed().as_millis();let _=done.send(());
        let present={
            let mut all=slots().lock().map_err(|_|"Source unavailable.")?;
            if let Some(o)=all.active.as_mut().filter(|o|o.id==token&&o.review.as_ref().is_some_and(|c|Arc::ptr_eq(c,&cancel))){
                o.review=None;true
            }else{false}
        };
        let current=present&&!cancel.load(Ordering::Acquire)&&state.decision_epoch.load(Ordering::Acquire)==epoch&&desktop::edge_allowed(&state);
        let mut receipt=json!({"status":answer.status,"decision":answer.decision,"nativeCurrent":current,"modelMs":elapsed});
        if paired_contact(){receipt["touchAgeMs"]=json!(age);}
        Ok(receipt)
    }).await.map_err(|_|"Window choice worker unavailable.".to_owned())?
}
