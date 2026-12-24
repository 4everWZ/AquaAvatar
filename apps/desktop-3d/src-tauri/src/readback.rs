//! Explicitly synthesize a completed bubble with an installed Windows Mandarin voice. No audio device.
use super::DesktopHostState;
use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

const SCRIPT: &str = r#"
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$request=[Console]::In.ReadToEnd() | ConvertFrom-Json
$s=New-Object -ComObject SAPI.SpMemoryStream
$f=New-Object -ComObject SAPI.SpAudioFormat; $f.Type=26; $s.Format=$f
$v=New-Object -ComObject SAPI.SpVoice; $v.AllowAudioOutputFormatChangesOnNextSet=$false; $v.AudioOutputStream=$s
$token=$null
foreach($name in @('Huihui','Yaoyao','Kangkang')){
  $key='HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\MSTTS_V110_zhCN_'+$name+'M'
  if(Test-Path -LiteralPath ('Registry::'+$key)){
     try{$tok=New-Object -ComObject SAPI.SpObjectToken;$tok.SetId($key);$v.Voice=$tok;$token=$tok;break}catch{}
  }
}
if(-not $token){exit 3}
if($request.op -eq 'probe'){[Console]::Write($token.GetDescription());exit 0}
if($request.op -ne 'speak' -or !$request.text){exit 4}
[void]$v.Speak([string]$request.text,16) # SVSFIsNotXML: literal text, never filenames, SSML or external references.
if($s.Format.GetWaveFormatEx().SamplesPerSec -ne 24000){exit 5}
$b=[byte[]]$s.GetData();[Console]::OpenStandardOutput().Write($b,0,$b.Length)
"#;
const PCM_MAX: usize = 24_000 * 2 * 22;
fn installed_worker(req: serde_json::Value, cancel: &AtomicBool) -> Result<Vec<u8>, String> {
    if cancel.load(Ordering::Acquire) {
        return Err("朗读已停止。".into());
    }
    let exe =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("缺少 Windows 语音组件。")?)
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut child = Command::new(exe)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            SCRIPT,
        ])
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动本机语音。")?;
    let started = Instant::now();
    let sent = child
        .stdin
        .take()
        .is_some_and(|mut i| i.write_all(req.to_string().as_bytes()).is_ok());
    let stdout = child.stdout.take().expect("local speech stdout");
    let reader = thread::spawn(move || {
        let mut b = Vec::new();
        stdout
            .take((PCM_MAX + 1) as u64)
            .read_to_end(&mut b)
            .map(|_| b)
    });
    let result = loop {
        if !sent || cancel.load(Ordering::Acquire) || started.elapsed() > Duration::from_secs(18) {
            let _ = child.kill();
            let _ = child.wait();
            break false;
        }
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    let b = reader
        .join()
        .ok()
        .and_then(Result::ok)
        .filter(|v| !v.is_empty() && v.len() <= PCM_MAX);
    if cancel.load(Ordering::Acquire) {
        return Err("朗读已停止。".into());
    }
    if result {
        if let Some(b) = b {
            return Ok(b);
        }
    }
    Err("没有可用的本地普通话系统音色，或这段合成失败。".into())
}
fn voice() -> Option<String> {
    static NAME: OnceLock<Option<String>> = OnceLock::new();
    NAME.get_or_init(|| {
        installed_worker(serde_json::json!({"op":"probe"}), &AtomicBool::new(false))
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
            .filter(|n| n.len() < 200)
    })
    .clone()
}
fn segments(text: &str) -> Vec<String> {
    let mut buf = String::new();
    let mut out = vec![];
    let mut n = 0;
    for c in text.chars() {
        buf.push(c);
        n += 1;
        if n >= 28 || (n >= 6 && "。！？；.!?;\n".contains(c)) {
            if !buf.trim().is_empty() {
                out.push(std::mem::take(&mut buf));
            } else {
                buf.clear();
            }
            n = 0;
        }
    }
    if !buf.trim().is_empty() {
        out.push(buf);
    }
    out
}
struct Run {
    token: u64,
    parts: Vec<String>,
    next: usize,
    cancel: Arc<AtomicBool>,
}
#[derive(Default)]
pub(crate) struct Reader {
    inner: Mutex<(u64, Option<Run>)>,
}
impl Reader {
    pub(crate) fn active(&self) -> bool {
        self.inner.lock().is_ok_and(|s| s.1.is_some())
    }
    pub(crate) fn idle_busy(&self)->Option<bool>{Some(self.inner.lock().ok()?.1.is_some())}
    fn open(&self, text: &str) -> Result<(u64, usize), String> {
        let mut s = self.inner.lock().map_err(|_| "朗读状态不可用。")?;
        if s.1.is_some() {
            return Err("已有一条回复正在朗读。".into());
        }
        let parts = segments(text);
        if parts.is_empty() {
            return Err("这条回复没有正文。".into());
        }
        s.0 = s.0.checked_add(1).ok_or("无法开始朗读。")?;
        let id = s.0;
        let len = parts.len();
        s.1 = Some(Run {
            token: id,
            parts,
            next: 0,
            cancel: Arc::new(AtomicBool::new(false)),
        });
        Ok((id, len))
    }
    fn part(&self, id: u64, index: usize) -> Result<(String, Arc<AtomicBool>), String> {
        let mut s = self.inner.lock().map_err(|_| "朗读状态不可用。")?;
        let r =
            s.1.as_mut()
                .filter(|r| r.token == id && r.next == index)
                .ok_or("朗读已停止。")?;
        let p = r.parts.get(index).ok_or("没有下一段。")?.clone();
        r.next += 1;
        Ok((p, r.cancel.clone()))
    }
    pub(crate) fn stop(&self, id: Option<u64>) -> bool {
        if let Ok(mut s) = self.inner.lock() {
            if s.1
                .as_ref()
                .is_some_and(|r| id.is_none() || id == Some(r.token))
            {
                s.1.take().unwrap().cancel.store(true, Ordering::Release);
                return true;
            }
        }
        false
    }
}
pub(crate) fn revoke(app: &AppHandle, state: &DesktopHostState) {
    if state.readback.stop(None) {
        let _ = app.emit_to("bubble", "aqua:readback-stop", ());
    }
}
fn origin(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "bubble" {
        return Err("请从个人聊天里的已显示回复发起朗读。".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn readback_voice(window: WebviewWindow) -> Result<Option<String>, String> {
    origin(&window)?;
    tauri::async_runtime::spawn_blocking(voice)
        .await
        .map_err(|_| "无法探测系统音色。".into())
}
#[tauri::command]
pub fn readback_open(
    window: WebviewWindow,
    state: State<'_, DesktopHostState>,
    index: usize,
    expected: String,
) -> Result<(u64, usize), String> {
    origin(&window)?;
    if !super::desktop::readback_check() && !window.is_visible().unwrap_or(false) {
        return Err("请先打开可见的聊天气泡。".into());
    }
    if !super::desktop::readback_allowed(&state) || voice().is_none() {
        return Err("当前不允许本地朗读或未安装普通话系统音色。".into());
    }
    let _idle=super::bubble::idle_transition(window.app_handle(),true);
    let text = state.chat.displayed_reply(index, &expected)?;
    let (token, n) = state.readback.open(&text)?;
    if !super::desktop::readback_allowed(&state) {
        state.readback.stop(Some(token));
        return Err("当前不允许本地朗读。".into());
    }
    Ok((token, n))
}
#[tauri::command]
pub async fn readback_part(
    window: WebviewWindow,
    token: u64,
    index: usize,
) -> Result<tauri::ipc::Response, String> {
    origin(&window)?;
    let app = window.app_handle().clone();
    let _idle=super::bubble::idle_transition(&app,true);
    let (text, cancel) = app
        .state::<DesktopHostState>()
        .readback
        .part(token, index)?;
    let guard = cancel.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        installed_worker(serde_json::json!({"op":"speak","text":text}), &guard)
    })
    .await
    .map_err(|_| "本地合成未完成。")??;
    if cancel.load(Ordering::Acquire) || bytes.len() % 2 != 0 {
        return Err("朗读已停止。".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}
#[tauri::command]
pub fn readback_stop(
    window: WebviewWindow,
    state: State<'_, DesktopHostState>,
    token: u64,
) -> Result<(), String> {
    origin(&window)?;
    state.readback.stop(Some(token));
    Ok(())
}

#[cfg(debug_assertions)]
pub(crate) fn fixture() -> super::Chat {
    use aqua_companion::chat::{
        Backend, ChatDoneMeta, ChatRequest, CompactTurn, Failure, ProbeMeta,
    };
    struct Local;
    impl Backend for Local {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
            Ok(ProbeMeta {
                ctx_size: Some(4096),
                ..Default::default()
            })
        }
        fn run(
            &self,
            req: &ChatRequest,
            _: &AtomicBool,
            emit: &mut dyn FnMut(&str),
        ) -> Result<ChatDoneMeta, Failure> {
            match req.messages.last().map(|m| m.text.as_str()) {
                Some(t) if t.contains("你好，Aqua") => emit("你好，今晚想喝什么？"),
                Some(t) if t.contains("绿茶还是红茶") => emit("我去泡茶，我想喝绿茶。"),
                _ => return Err(Failure::Reply("未知的隔离测试消息。")),
            }
            Ok(Default::default())
        }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> {
            Err(Failure::Reply("not used"))
        }
    }
    super::Chat::new(
        Some(Arc::new(Local)),
        super::ChatStore::in_memory(),
        true,
        Arc::new(|_, _| {}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancelled_reader_cannot_reuse_a_new_read_or_repeat_a_chunk() {
        let r = Reader::default();
        let s = "你好，Aqua。今天喝绿茶吗？";
        let (a, na) = r.open(s).unwrap();
        let (_, old) = r.part(a, 0).unwrap();
        assert_eq!(segments(s).concat(), s);
        assert!(na >= 1);
        assert!(r.part(a, 0).is_err());
        assert!(r.stop(Some(a)));
        assert!(old.load(Ordering::Acquire));
        let (b, _) = r.open(s).unwrap();
        assert!(!r.stop(Some(a)));
        assert!(r.part(a, 1).is_err());
        assert!(r.part(b, 0).is_ok());
        assert!(r.stop(None));
    }
}
