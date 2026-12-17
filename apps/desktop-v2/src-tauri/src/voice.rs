use super::{chat, id_of, jetson, AppHandle, Host, Manager, Result, WebviewWindow};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    mem::size_of,
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
};
use windows_sys::Win32::System::JobObjects::*;

const UNAVAILABLE: &str = "语音组件不可用，请检查本机语音包和 Jetson。";

// An abrupt GUI exit must also stop the worker's microphone, playout and
// SSH descendants. No capture command is sent until assignment succeeds.
fn guard(child: &Child) -> Result<OwnedHandle> {
    // SAFETY: the job is private, handles remain valid for each call and
    // the layout and length are those of the Windows SDK structure.
    unsafe {
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {
            return Err(UNAVAILABLE.into());
        }
        let job = OwnedHandle::from_raw_handle(handle);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ) == 0
            || AssignProcessToJobObject(handle, child.as_raw_handle()) == 0
        {
            return Err(UNAVAILABLE.into());
        }
        Ok(job)
    }
}

struct Session {
    owner: usize,
    token: Arc<()>,
    _job: OwnedHandle,
    input: ChildStdin,
    context: String,
}
impl Session {
    fn send(&mut self, packet: Value) -> Result {
        writeln!(self.input, "{packet}").map_err(|_| UNAVAILABLE.to_owned())
    }
}

pub struct Calls {
    root: Option<PathBuf>,
    current: Mutex<Option<Session>>,
}

impl Calls {
    pub fn new(host: &Host) -> Self {
        let root = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|p| p.to_owned()))
            .filter(|p| {
                (!host.verify || host.verify_voice)
                    && host.character.is_none()
                    && jetson::configured().is_some()
                    && p.join("voice/node.exe").is_file()
                    && p.join("voice/tools/jetson/voice-host.mjs").is_file()
            });
        Self {
            root,
            current: Mutex::new(None),
        }
    }
    pub fn available(&self) -> bool {
        self.root.is_some()
    }
    pub fn active(&self, id: usize) -> bool {
        self.current
            .lock()
            .is_ok_and(|s| s.as_ref().is_some_and(|c| c.owner == id))
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Output {
    State { state: String },
    Frame { speech: f64 },
    Interrupted,
    Error,
}
fn packet(line: &str) -> Option<Value> {
    match serde_json::from_str(line).ok()? {
        Output::State { state }
            if matches!(
                state.as_str(),
                "connecting" | "listening" | "thinking" | "speaking" | "ended"
            ) =>
        {
            Some(json!({"state":state}))
        }
        Output::Frame { speech } if (0.0..=1.0).contains(&speech) => Some(json!({"speech":speech})),
        Output::Interrupted => Some(json!({"interrupted":true})),
        // Never forward stdout, file paths or raw diagnostics into scripts.
        _ => None,
    }
}

fn deliver(app: &AppHandle, id: usize, data: &Value) {
    let script = format!("window.dispatchEvent(new CustomEvent('aqua:voice',{{detail:{data}}}))");
    for prefix in ["pet", "bubble"] {
        if prefix == "bubble" && data.get("speech").is_some() {
            continue;
        }
        if let Some(window) = app.get_webview_window(&format!("{prefix}-{id}")) {
            let _ = window.eval(&script);
        }
    }
}

fn finish(app: &AppHandle, owner: Option<usize>, failed: bool) {
    let Some(calls) = app.try_state::<Calls>() else {
        return;
    };
    let Ok(mut current) = calls.current.lock() else {
        return;
    };
    if current
        .as_ref()
        .is_some_and(|c| owner.is_none_or(|id| c.owner == id))
    {
        let id = current.take().unwrap().owner;
        drop(current);
        deliver(
            app,
            id,
            &json!({"state":if failed {"error"} else {"ended"}}),
        );
    }
}
pub fn revoke(app: &AppHandle) {
    finish(app, None, false)
}
pub fn window_closed(app: &AppHandle, label: &str) {
    if let Ok(id) = id_of(label, "bubble").or_else(|_| id_of(label, "pet")) {
        finish(app, Some(id), false);
    }
}
pub fn refresh(app: &AppHandle, id: usize) {
    let calls = app.state::<Calls>();
    if !calls.active(id) {
        return;
    }
    let Some(context) = app.state::<chat::Chat>().voice_context(id) else {
        return;
    };
    let Ok(mut current) = calls.current.lock() else {
        return;
    };
    let Some(call) = current
        .as_mut()
        .filter(|c| c.owner == id && c.context != context)
    else {
        return;
    };
    if call
        .send(json!({"type":"context","context":context}))
        .is_ok()
    {
        call.context = context;
    } else {
        drop(current);
        finish(app, Some(id), true);
    }
}

// All messages are applied on the UI thread. A late callback from even
// the same pet must not affect a subsequent call.
fn enqueue(app: &AppHandle, token: Arc<()>, event: Option<Value>) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let calls = handle.state::<Calls>();
        let owner = calls.current.lock().ok().and_then(|slot| {
            slot.as_ref()
                .filter(|c| Arc::ptr_eq(&c.token, &token))
                .map(|c| c.owner)
        });
        if let Some(id) = owner {
            match event {
                Some(v) if v["state"] != "ended" => deliver(&handle, id, &v),
                Some(_) => finish(&handle, Some(id), false),
                None => finish(&handle, Some(id), true),
            }
        }
    });
}

#[tauri::command]
pub fn voice_action(window: WebviewWindow, action: String, approved: Option<bool>) -> Result {
    let app = window.app_handle();
    let id = id_of(window.label(), "bubble")?;
    if action == "stop" {
        finish(app, Some(id), false);
        return Ok(());
    }
    let calls = app.state::<Calls>();
    let root = calls.root.as_ref().ok_or(UNAVAILABLE)?;
    let host = app.state::<Host>();
    let mut current = calls.current.lock().map_err(|_| UNAVAILABLE)?;
    if action == "interrupt" {
        return current
            .as_mut()
            .filter(|c| c.owner == id)
            .ok_or("通话已结束")?
            .send(json!({"type":"interrupt"}));
    }
    if action != "start"
        || approved != Some(true)
        || host.interaction.blocked()
        || !host.is_ready(window.label())
        || !window.is_visible().unwrap_or(false)
    {
        return Err("需要在当前聊天窗口确认本次通话。".into());
    }
    if current.is_some() {
        return Err("已有通话进行中。".into());
    }
    let context = app
        .state::<chat::Chat>()
        .voice_context(id)
        .ok_or("请等本轮文字回复结束。")?;
    let mut cmd = Command::new(root.join("voice/node.exe"));
    cmd.current_dir(root.join("voice"))
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .arg(root.join("voice/tools/jetson/voice-host.mjs"))
        .arg(root.join("aqua-jetson.json"))
        .creation_flags(0x0800_0000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if host.verify {
        cmd.arg("--fixture");
    }
    let mut child = cmd.spawn().map_err(|_| UNAVAILABLE)?;
    let job = guard(&child).inspect_err(|_| {
        let _ = child.kill();
        let _ = child.wait();
    })?;
    let token = Arc::new(());
    let mut call = Session {
        owner: id,
        token: token.clone(),
        _job: job,
        input: child.stdin.take().ok_or(UNAVAILABLE)?,
        context,
    };
    let stdout = child.stdout.take().ok_or(UNAVAILABLE)?;
    let handle = app.clone();
    thread::Builder::new()
        .name("voice-events".into())
        .spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Some(event) = line.ok().and_then(|s| packet(&s)) else {
                    break;
                };
                enqueue(&handle, token.clone(), Some(event));
            }
            enqueue(&handle, token, None);
            let _ = child.wait();
        })
        .map_err(|_| UNAVAILABLE)?;
    call.send(json!({"type":"start","approved":true,"context":call.context}))?;
    *current = Some(call);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_typed_signals_reach_the_surface() {
        assert_eq!(
            packet(r#"{"type":"frame","speech":0.3,"transcript":"discard"}"#),
            Some(json!({"speech":0.3}))
        );
        assert_eq!(
            packet(r#"{"type":"state","state":"listening"}"#),
            Some(json!({"state":"listening"}))
        );
        for value in [
            r#"{"type":"state","state":"listen"}"#,
            r#"{"type":"frame","speech":2}"#,
            r#"{"type":"error","code":"private"}"#,
            "broken",
        ] {
            assert!(packet(value).is_none());
        }
    }
}
