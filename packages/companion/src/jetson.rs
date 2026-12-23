//! Windows OpenSSH is the only network client. The WebView cannot choose
//! a command, machine, endpoint or session identifier.
use super::chat::{Backend, ChatDoneMeta, ChatRequest, CompactTurn, Failure, ProbeMeta};
use crate::chat_image::SelectedPng;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant},
};

#[cfg(debug_assertions)]
#[path = "jetson_window_pilot.rs"]
mod window_pilot;
#[cfg(debug_assertions)]
pub use window_pilot::window_check_backend;

// Shared by the one-shot and development-only warm transports: same model input and decoding.
fn motion_payload(req: &ChatRequest, system: &str, schema: &Value) -> Value {
    let mut messages = vec![json!({"role":"system","content":system})];
    messages.extend(req.messages.iter().map(|message| json!({"role":message.role,"content":message.text})));
    json!({
        "messages": messages, "max_tokens": req.max_tokens,
        "stream": true, "temperature": 0.7, "cache_prompt": false,
        "response_format": {"type":"json_schema","json_schema":{"name":"AquaDecision","schema":schema,"strict":true}}
    })
}

const LOST: &str = "未能连接 Jetson，请检查设备和 SSH 配置。";
const BROKEN: &str = "回复连接中断，已保留收到的内容。";
const UPGRADE: &str = "Jetson 服务端协议版本过旧，请升级服务端。";
// Compile the reviewed relay and identity into the same artifact as motion.
// The installed container can predate this protocol. Never interpolate
// messages, paths, device configuration or any WebView data into the command.
fn chat_remote() -> &'static str {
    static COMMAND: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    COMMAND.get_or_init(|| {
        let relay = include_str!("../../../tools/jetson-chat/stream.py").replace("\r\n", "\n");
        let persona = include_str!("../../../tools/jetson-chat/persona.txt").trim();
        let code = format!("PACKAGED_PERSONA = {}\n{relay}", json!(persona));
        format!("docker exec -i aqua-companion python3 -u -c '{}'", code.replace('\'', "'\\''"))
    })
}
// One transient, constrained body-intent request to the same local llama
// server. Older deployed conversational relays have no schema parameter.
// Request data is sent over stdin and the process never writes to disk.
const AUTONOMY_REMOTE: &str = r#"docker exec -i aqua-companion python3 -u -c 'import json,os,sys,threading,urllib.request
data = sys.stdin.buffer.readline(1048576)
def watch():
    os.read(0,1)
    os._exit(0)
threading.Thread(target=watch,daemon=True).start()
try:
    req = urllib.request.Request("http://127.0.0.1:8080/v1/chat/completions",data=data,headers={"Content-Type":"application/json"})
    stopped = False
    sse_done = False
    with urllib.request.urlopen(req,timeout=60) as response:
        for line in response:
            if not line.startswith(b"data:"):
                continue
            payload = line[5:].strip()
            if payload == b"[DONE]":
                sse_done = True
                break
            event = json.loads(payload)
            choices = event.get("choices",[])
            if choices:
                choice = choices[0]
                delta = choice.get("delta",{}).get("content")
                finish = choice.get("finish_reason")
                if stopped and (delta or finish is not None):
                    raise ValueError("data after stop")
                if delta:
                    print(json.dumps({"delta":delta}),flush=True)
                if finish is not None:
                    if finish != "stop":
                        raise ValueError("incomplete decision")
                    stopped = True
    if not (stopped and sse_done):
        raise ValueError("incomplete stream")
    print(json.dumps({"done":True,"finish_reason":"stop","sse_done":True}),flush=True)
except Exception:
    print(json.dumps({"error":"unavailable"}),flush=True)
'"#;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Jetson {
    host: String,
    #[cfg(debug_assertions)]
    #[serde(skip)]
    chat_pilot: bool,
    #[cfg(debug_assertions)]
    #[serde(skip)]
    voice_pilot: bool,
}

fn valid(alias: &str) -> bool {
    alias.len() <= 64
        && alias
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && alias
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

pub fn configured() -> Option<Arc<dyn Backend>> {
    let path = env::current_exe().ok()?.with_file_name("aqua-jetson.json");
    configured_at(&path)
}

pub fn configured_at(path: &std::path::Path) -> Option<Arc<dyn Backend>> {
    let raw = fs::read(path).ok()?;
    let device: Jetson = serde_json::from_slice(&raw).ok()?;
    valid(&device.host).then(|| Arc::new(device) as Arc<dyn Backend>)
}

// An explicit development-only route to the isolated loopback test server.
// It has no persistent device setting and is never set from a WebView.
#[cfg(debug_assertions)]
pub fn image_check_backend(alias: String) -> Option<Arc<dyn Backend>> {
    valid(&alias).then(|| Arc::new(Jetson { host: alias, chat_pilot: true, voice_pilot:false }) as Arc<dyn Backend>)
}

#[cfg(debug_assertions)]
pub fn voice_check_backend(alias: String) -> Option<Arc<dyn Backend>> {
    valid(&alias).then(|| Arc::new(Jetson { host: alias, chat_pilot:false, voice_pilot:true }) as Arc<dyn Backend>)
}

fn voice_remote() -> &'static str {
    static COMMAND:std::sync::OnceLock<String>=std::sync::OnceLock::new();
    COMMAND.get_or_init(||{
        let src=include_str!("../../../tools/jetson/omni-voice-turn.mjs").replace("\r\n","\n");
        format!("docker exec -i aqua-companion node --input-type=module -e '{}'",src.replace('\'',"'\\''"))
    })
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum StreamKind {
    Probe,
    Voice,
    Transcription,
    Chat,
    Autonomy,
    Compact,
    Invite,
}

#[derive(Default)]
struct StreamOutcome {
    probe: ProbeMeta,
    voice: Option<super::chat::VoiceWire>,
    transcript: Option<String>,
    done: ChatDoneMeta,
    summary: String,
    invite: Option<String>,
}

fn map_error(code: &str) -> Failure {
    match code {
        "unsupported_modality" => Failure::Reply("设备当前不能看图，图片未被处理。"),
        "invalid_attachment" => Failure::Reply("图片格式或大小不受支持，未被处理。"),
        "upgrade" => Failure::Offline(UPGRADE),
        "limit" => Failure::Reply("本次回复达到长度上限，已保留片段。"),
        "context" => Failure::Reply("超出模型上下文，请缩短消息或清空对话后重试。"),
        "incomplete" => Failure::Offline(BROKEN),
        _ => Failure::Offline("Jetson 模型暂不可用，请稍后重新连接。"),
    }
}

fn accept(
    line: &str,
    kind: StreamKind,
    emit: &mut dyn FnMut(&str),
    outcome: &mut StreamOutcome,
) -> Result<bool, Failure> {
    let Ok(val) = serde_json::from_str::<Value>(line) else {
        return Err(if kind == StreamKind::Probe { LOST } else { BROKEN }.into());
    };
    let Some(obj) = val.as_object() else {
        return Err(if kind == StreamKind::Probe { LOST } else { BROKEN }.into());
    };
    if let Some(code) = obj.get("error").and_then(Value::as_str) {
        return Err(if kind == StreamKind::Probe && code != "upgrade" {
            LOST.into()
        } else {
            map_error(code)
        });
    }
    match kind {
        StreamKind::Probe => {
            if obj.get("ready").and_then(Value::as_u64) == Some(2) && obj.get("delta").is_none() {
                outcome.probe.vision = obj.get("input_modalities").and_then(|m| m.get("vision")).and_then(Value::as_bool) == Some(true);
                let audio_profile=obj.get("profile").and_then(Value::as_str)==Some("lfm3-omni-2b")
                    && obj.get("input_modalities").and_then(|m|m.get("audio")).and_then(Value::as_bool)==Some(true);
                outcome.probe.voice_clip=audio_profile && obj.get("voice_clip").and_then(Value::as_bool)==Some(true);
                outcome.probe.mandarin_asr=audio_profile && obj.get("mandarin_asr").and_then(Value::as_bool)==Some(true);
                outcome.probe.ctx_size = obj
                    .get("ctx_size")
                    .and_then(Value::as_u64)
                    .map(|v| v as usize);
                outcome.probe.persona_tokens = obj
                    .get("persona_tokens")
                    .and_then(Value::as_u64)
                    .map(|v| v as usize);
                return Ok(true);
            }
            Err(LOST.into())
        }
        StreamKind::Transcription => {
            if obj.len()!=2 || obj.get("transcribed")!=Some(&Value::Bool(true)){return Err(BROKEN.into());}
            let s=obj.get("text").and_then(Value::as_str).map(str::trim).filter(|v|!v.is_empty() && v.chars().count()<=2400).ok_or(Failure::Reply("没有识别到文字。"))?;
            outcome.transcript=Some(s.into()); Ok(true)
        }
        StreamKind::Voice => {
            if obj.get("voice")!=Some(&Value::Bool(true)){return Err(BROKEN.into());}
            outcome.voice=serde_json::from_value(val).ok();
            if outcome.voice.is_none(){return Err(BROKEN.into());} Ok(true)
        }
        StreamKind::Chat | StreamKind::Autonomy => {
            if obj.len() == 1 {
                if let Some(text) = obj.get("delta").and_then(Value::as_str) {
                    emit(text);
                    return Ok(false);
                }
            }
            if obj.get("done").and_then(Value::as_bool) == Some(true) && obj.get("delta").is_none() {
                if kind == StreamKind::Autonomy
                    && (obj.get("finish_reason").and_then(Value::as_str) != Some("stop")
                        || obj.get("sse_done").and_then(Value::as_bool) != Some(true))
                {
                    return Err(BROKEN.into());
                }
                outcome.done.prompt_tokens = obj
                    .get("prompt_tokens")
                    .and_then(Value::as_u64)
                    .map(|v| v as usize);
                outcome.done.cached_tokens = obj
                    .get("cached_tokens")
                    .and_then(Value::as_u64)
                    .map(|v| v as usize);
                outcome.done.life_invites = obj.get("life_invites").and_then(Value::as_u64) == Some(1);
                return Ok(true);
            }
            Err(BROKEN.into())
        }
        StreamKind::Compact => {
            if obj.get("delta").is_none() {
                if let Some(summary) = obj.get("summary").and_then(Value::as_str) {
                    let trimmed = summary.trim();
                    if !trimmed.is_empty() {
                        outcome.summary = trimmed.to_owned();
                        return Ok(true);
                    }
                }
            }
            Err(BROKEN.into())
        }
        StreamKind::Invite => {
            if obj.len() != 1 {
                return Err(BROKEN.into());
            }
            let Some(value) = obj.get("invite").and_then(Value::as_str) else {
                return Err(BROKEN.into());
            };
            // The local life scheduler validates the target against the
            // current pack and activity just like a furniture invitation.
            if !matches!(value,"none"|"read"|"nap"|"desk_start"|"desk_stop"){return Err(BROKEN.into());}
            outcome.invite = (value != "none").then(|| value.to_string());
            Ok(true)
        }
    }
}

impl Jetson {
    fn execute(
        &self,
        request: String,
        kind: StreamKind,
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(&str),
    ) -> Result<StreamOutcome, Failure> {
        #[cfg(debug_assertions)]
        if self.chat_pilot {
            let command = chat_remote().replacen("docker exec -i aqua-companion python3 ", "env AQUA_LLAMA_PORT=18082 AQUA_CHAT_PROFILE=lfm3-omni-2b python3 ", 1);
            return self.execute_remote(&command, request, kind, cancel, emit);
        }
        #[cfg(debug_assertions)]
        if self.voice_pilot {
            let command=chat_remote().replacen("docker exec -i aqua-companion ","docker exec -i aqua-companion-omni-pilot ",1);
            return self.execute_remote(&command,request,kind,cancel,emit);
        }
        self.execute_remote(chat_remote(), request, kind, cancel, emit)
    }

    fn execute_remote(
        &self,
        remote: &str,
        mut request: String,
        kind: StreamKind,
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(&str),
    ) -> Result<StreamOutcome, Failure> {
        let system = PathBuf::from(env::var_os("SystemRoot").ok_or(LOST)?);
        request.push('\n');
        let deadline = Instant::now() + Duration::from_secs(match kind {
            StreamKind::Probe | StreamKind::Invite => 12,
            _ => 150,
        });
        let mut child = Command::new(system.join(r"System32\OpenSSH\ssh.exe"))
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .args([
                "-T",
                "-oBatchMode=yes",
                "-oStrictHostKeyChecking=yes",
                "-oConnectTimeout=6",
                "-oClearAllForwardings=yes",
                "-oForwardAgent=no",
                "-oForwardX11=no",
                "-oServerAliveInterval=5",
                "-oServerAliveCountMax=2",
                &self.host,
                remote,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| LOST)?;
        let mut input = child.stdin.take().expect("piped stdin");
        let output = child.stdout.take().expect("piped stdout");
        let (tx, rx) = mpsc::sync_channel(16);
        let reader = thread::Builder::new()
            .name("aqua-ssh".into())
            .spawn(move || {
                if input.write_all(request.as_bytes()).is_err() {
                    return;
                }
                let cap=if kind==StreamKind::Voice { 1_450_000 } else { 512 * 1024 };
                for line in BufReader::new(output.take(cap)).lines() {
                    let Ok(line) = line else { break };
                    if tx.send(line).is_err() {
                        break;
                    }
                }
            });
        let mut outcome = StreamOutcome::default();
        let result = (|| {
            let mut received = false;
            loop {
                if cancel.load(Ordering::Acquire) {
                    return Ok(());
                }
                if Instant::now() >= deadline {
                    return Err("Jetson 请求超时。".into());
                }
                match rx.recv_timeout(Duration::from_millis(35)) {
                    Ok(line) => {
                        if accept(&line, kind, emit, &mut outcome)? {
                            return Ok(());
                        }
                        received = true;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        return Err(if received { BROKEN } else { LOST }.into());
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
            }
        })();
        drop(rx);
        let _ = child.kill();
        let _ = child.wait();
        if let Ok(reader) = reader {
            let _ = reader.join();
        }
        result.map(|()| outcome)
    }
}

impl Jetson {
    fn clip_request(&self,req:&Value,kind:StreamKind,cancel:&AtomicBool)->Result<StreamOutcome,Failure>{
        let request=req.to_string();
        if request.len()>1024*1024-1{return Err(Failure::Reply("音频与上下文超过单次上限。"));}
        let cmd=voice_remote();
        #[cfg(debug_assertions)]
        let pilot=cmd.replacen("docker exec -i aqua-companion ","docker exec -i aqua-companion-omni-pilot ",1);
        #[cfg(debug_assertions)]
        let cmd=if self.voice_pilot{&pilot}else{cmd};
        self.execute_remote(cmd,request,kind,cancel,&mut |_|{})
    }
}
impl Backend for Jetson {
    fn voice(&self,req:&Value,cancel:&AtomicBool)->Result<super::chat::VoiceWire,Failure>{
        self.clip_request(req,StreamKind::Voice,cancel)?.voice.ok_or(Failure::Reply("这段语音已停止。"))
    }
    fn transcribe_zh(&self,req:&Value,cancel:&AtomicBool)->Result<String,Failure>{
        self.clip_request(req,StreamKind::Transcription,cancel)?.transcript.ok_or(Failure::Reply("这段转写已停止。"))
    }
    fn invite(&self,text:&str,cancel:&AtomicBool)->Option<String>{
        self.invite_with_desk_state(text,None,cancel)
    }
    fn invite_with_desk_state(&self,text:&str,desk_state:Option<&str>,cancel:&AtomicBool)->Option<String>{
        let mut payload=json!({"version":2,"op":"invite","watch":true,"text":text});
        if let Some(state)=desk_state.filter(|v|matches!(*v,"ready"|"active")){
            payload["desk_state"]=json!(state);
        }
        self.execute(payload.to_string(),StreamKind::Invite,cancel,&mut |_| {}).ok().and_then(|out|out.invite)
    }

    fn probe(&self, cancel: &AtomicBool) -> Result<ProbeMeta, Failure> {
        let req = json!({"version":2,"op":"probe","watch":true,"messages":[]}).to_string();
        self.execute(req, StreamKind::Probe, cancel, &mut |_| {})
            .map(|o| o.probe)
    }

    fn run(
        &self,
        req: &ChatRequest,
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(&str),
    ) -> Result<ChatDoneMeta, Failure> {
        self.execute(turn_envelope(req, None)?, StreamKind::Chat, cancel, emit)
            .map(|o| o.done)
    }

    fn run_image(&self, req: &ChatRequest, image: &SelectedPng, cancel: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        self.execute(turn_envelope(req, Some(image))?, StreamKind::Chat, cancel, emit).map(|o| o.done)
    }

    fn decide_motion(
        &self,
        req: &ChatRequest,
        system: &str,
        schema: &Value,
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(&str),
    ) -> Result<ChatDoneMeta, Failure> {
        let payload = motion_payload(req,system,schema).to_string();
        // Image/text verification targets the already isolated workstation loopback,
        // never the everyday Orin container. The request still uses the regular SSE+schema path.
        #[cfg(debug_assertions)]
        if self.chat_pilot {
            let remote=AUTONOMY_REMOTE.replace("docker exec -i aqua-companion python3 ","python3 ").replace("127.0.0.1:8080/v1/","127.0.0.1:18082/v1/");
            return self.execute_remote(&remote,payload,StreamKind::Autonomy,cancel,emit).map(|r|r.done);
        }
        self.execute_remote(AUTONOMY_REMOTE, payload, StreamKind::Autonomy, cancel, emit).map(|result| result.done)
    }

    fn compact(
        &self,
        prior_summary: &str,
        turns: &[CompactTurn],
        cancel: &AtomicBool,
    ) -> Result<String, Failure> {
        let payload = json!({
            "version": 2,
            "op": "compact",
            "watch": true,
            "prior_summary": prior_summary,
            "turns": turns,
        })
        .to_string();
        self.execute(payload, StreamKind::Compact, cancel, &mut |_| {})
            .map(|o| o.summary)
    }
}

fn turn_envelope(req: &ChatRequest, image: Option<&SelectedPng>) -> Result<String, Failure> {
    let mut p = json!({"version":2,"watch":true,"scene":(!req.scene.is_empty()).then_some(req.scene.as_str()),
        "messages":req.messages,"summary":req.summary,"memories":req.memories,"max_tokens":req.max_tokens,
        "reset_cache":req.reset_cache || image.is_some()});
    if let Some(png) = image {
        p["op"] = json!("media");
        p["attachment"] = json!({"mime":"image/png","data":png.encoded()});
    } else { p["op"] = json!("chat"); p["life_invites"] = json!(1); }
    let line=p.to_string();
    if line.len()+1 > 1024*1024 { return Err(Failure::Reply("图片和对话超过传输上限，请缩小图片或压缩对话。")); }
    Ok(line)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_is_a_single_host_alias() {
        assert!(valid("example-device_1.test"));
        for host in ["", "-v", "a -v", "user@a", "a;whoami", "a\n", "a/b"] {
            assert!(!valid(host));
        }
        assert!(serde_json::from_str::<Jetson>(r#"{"host":"local","command":"other"}"#).is_err());
    }

    #[test]
    fn recognition_negotiation_and_transcript_results_are_separate_from_audio_delivery() {
        let mut o=StreamOutcome::default();
        let mut p=json!({"ready":2,"profile":"lfm3-omni-2b","input_modalities":{"audio":true},"voice_clip":true});
        accept(&p.to_string(),StreamKind::Probe,&mut |_|panic!(),&mut o).unwrap();
        assert!(o.probe.voice_clip && !o.probe.mandarin_asr);
        p["voice_clip"]=json!(false);p["mandarin_asr"]=json!(true);
        accept(&p.to_string(),StreamKind::Probe,&mut |_|panic!(),&mut o).unwrap();
        assert!(!o.probe.voice_clip && o.probe.mandarin_asr);
        let transcript=r#"{"transcribed":true,"text":"临时转写"}"#;let audio=r#"{"voice":true,"samples":2400}"#;
        assert!(accept(transcript,StreamKind::Transcription,&mut |_|panic!(),&mut o).unwrap());
        assert_eq!(o.transcript.as_deref(),Some("临时转写"));
        assert!(accept(transcript,StreamKind::Voice,&mut |_|panic!(),&mut o).is_err());
        assert!(accept(audio,StreamKind::Transcription,&mut |_|panic!(),&mut o).is_err());
        assert!(accept(r#"{"transcribed":true,"text":"  "}"#,StreamKind::Transcription,&mut |_|panic!(),&mut o).is_err());
    }

    #[test]
    fn media_gate_and_payload_do_not_replay_or_advertise_unprobed_inputs() {
        let mut out=StreamOutcome::default();
        accept(r#"{"ready":2,"input_modalities":{"vision":true}}"#,StreamKind::Probe,&mut |_|{},&mut out).unwrap();
        assert!(out.probe.vision);
        accept(r#"{"ready":2,"ctx_size":4096}"#,StreamKind::Probe,&mut |_|{},&mut out).unwrap();
        assert!(!out.probe.vision);
        let req=ChatRequest{messages:vec![],scene:String::new(),summary:None,memories:vec![],max_tokens:120,reset_cache:false};
        let sample="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSr8AAAAASUVORK5CYII=";
        let image=SelectedPng::new(sample.to_string()).unwrap();
        let media:Value=serde_json::from_str(&turn_envelope(&req,Some(&image)).unwrap()).unwrap();
        let text:Value=serde_json::from_str(&turn_envelope(&req,None).unwrap()).unwrap();
        assert_eq!(media["op"],"media"); assert_eq!(media["attachment"]["data"],sample); assert_eq!(media["reset_cache"],true);
        assert!(media.get("life_invites").is_none());
        assert_eq!(text["op"],"chat"); assert!(text.get("attachment").is_none() && !text.to_string().contains(sample));
    }

    #[test]
    fn proposal_packets_are_out_of_band_and_cannot_supply_an_owner_or_revision() {
        let mut out = StreamOutcome::default();
        let mut parse = |line, kind| accept(line, kind, &mut |_| panic!(), &mut out);
        assert!(parse(r#"{"done":true,"life_invites":1}"#, StreamKind::Chat).unwrap());
        assert!(parse(r#"{"invite":"nap"}"#, StreamKind::Chat).is_err());
        assert!(parse(r#"{"delta":"nap"}"#, StreamKind::Invite).is_err());
        assert!(parse(r#"{"invite":"nap","owner":2}"#, StreamKind::Invite).is_err());
        assert!(parse(r#"{"invite":"read","revision":1}"#, StreamKind::Invite).is_err());
        assert!(parse(r#"{"invite":"read"}"#, StreamKind::Invite).unwrap());
        assert_eq!(out.invite.as_deref(), Some("read"));
        assert!(out.done.life_invites);
    }

    #[test]
    fn v2_packets_stream_cleanly_and_keep_device_errors_private() {
        let mut out = StreamOutcome::default();
        assert_eq!(
            accept(r#"{"ready":2,"ctx_size":16384,"persona_tokens":240}"#, StreamKind::Probe, &mut |_| panic!(), &mut out),
            Ok(true)
        );
        assert_eq!(out.probe.ctx_size, Some(16384));
        assert_eq!(out.probe.persona_tokens, Some(240));
        assert!(accept(r#"{"ready":1}"#, StreamKind::Probe, &mut |_| panic!(), &mut out).is_err());

        for bad in [
            r#"{"ready":2}"#,
            r#"{"done":false}"#,
            r#"{"error":"private"}"#,
            "private",
            r#"{"delta":"private","done":true}"#,
        ] {
            let err = accept(bad, StreamKind::Chat, &mut |_| panic!(), &mut out).unwrap_err();
            assert!(!format!("{err:?}").contains("private"));
        }
        assert_eq!(accept(r#"{"error":"upgrade"}"#, StreamKind::Chat, &mut |_| panic!(), &mut out), Err(Failure::Offline(UPGRADE)));
        assert!(matches!(accept(r#"{"error":"limit"}"#, StreamKind::Chat, &mut |_| panic!(), &mut out), Err(Failure::Reply(_))));

        let mut s = String::new();
        assert_eq!(accept(r#"{"delta":"你好"}"#, StreamKind::Chat, &mut |x| s.push_str(x), &mut out), Ok(false));
        assert_eq!(s, "你好");
        assert_eq!(
            accept(r#"{"done":true,"prompt_tokens":400,"cached_tokens":250}"#, StreamKind::Chat, &mut |_| panic!(), &mut out),
            Ok(true)
        );
        assert_eq!(out.done, ChatDoneMeta { prompt_tokens: Some(400), cached_tokens: Some(250), life_invites: false });

        let mut compact_out = StreamOutcome::default();
        assert_eq!(
            accept(r#"{"summary":"已确认喜欢热白饭。"}"#, StreamKind::Compact, &mut |_| panic!(), &mut compact_out),
            Ok(true)
        );
        assert_eq!(compact_out.summary, "已确认喜欢热白饭。");
        assert!(accept(r#"{"summary":"   "}"#, StreamKind::Compact, &mut |_| panic!(), &mut compact_out).is_err());
    }

    #[test]
    fn autonomous_stream_requires_stop_and_sse_termination() {
        let mut outcome = StreamOutcome::default();
        let mut output = String::new();
        assert_eq!(accept(r#"{"delta":"{\"action\":\"keep\"}"}"#, StreamKind::Autonomy, &mut |delta| output.push_str(delta), &mut outcome), Ok(false));
        assert_eq!(output, r#"{"action":"keep"}"#);
        for incomplete in [
            r#"{"done":true}"#,
            r#"{"done":true,"finish_reason":"stop"}"#,
            r#"{"done":true,"finish_reason":"length","sse_done":true}"#,
            r#"{"done":true,"finish_reason":"stop","sse_done":false}"#,
        ] {
            assert!(accept(incomplete, StreamKind::Autonomy, &mut |_| panic!(), &mut outcome).is_err());
        }
        assert_eq!(accept(r#"{"done":true,"finish_reason":"stop","sse_done":true}"#, StreamKind::Autonomy, &mut |_| panic!(), &mut outcome), Ok(true));
    }
}
