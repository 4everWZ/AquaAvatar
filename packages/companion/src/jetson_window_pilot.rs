//! Debug verifier only: one owned stdio link to the isolated window-choice model.
//! A caller's first observation is never queued behind dialing, and cancellation cannot
//! replay into a later opportunity. This backend cannot do ordinary chat, files or speech.
use super::{motion_payload, valid};
use crate::chat::{Backend, ChatDoneMeta, ChatRequest, CompactTurn, Failure, ProbeMeta};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    env,
    io::{BufRead, BufReader, Read, Write},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

const UNAVAILABLE: &str = "测试注意力中继未就绪。";
const CLOSED: &str = "本次注意力中继已关闭。";
const FUSE: Duration = Duration::from_secs(3); // transport fuse only, not the 900 ms gaze authority

#[derive(Deserialize, Debug)]
#[serde(tag = "event", rename_all = "snake_case", deny_unknown_fields)]
enum Frame {
    Ready { protocol: u8 },
    Done { id: u64, raw: String },
    Error { id: u64 },
}

struct Link {
    child: Option<Child>,
    input: ChildStdin,
    output: mpsc::Receiver<Frame>,
    ready: bool,
    next: u64,
}

impl Link {
    fn start(mut cmd: Command) -> Result<Self, Failure> {
        let mut child = cmd
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| UNAVAILABLE)?;
        let input = child.stdin.take().expect("piped stdio");
        let mut reader = BufReader::new(child.stdout.take().expect("piped stdout"));
        let (tx, output) = mpsc::sync_channel(2);
        std::thread::spawn(move || loop {
            let mut b = Vec::with_capacity(192);
            if reader
                .by_ref()
                .take(1025)
                .read_until(b'\n', &mut b)
                .unwrap_or(0)
                == 0
                || b.len() > 1024
                || b.last() != Some(&b'\n')
            {
                break;
            }
            let Ok(m) = serde_json::from_slice::<Frame>(&b) else {
                break;
            };
            if tx.send(m).is_err() {
                break;
            }
        });
        Ok(Self {
            child: Some(child),
            input,
            output,
            ready: false,
            next: 0,
        })
    }
    fn warm(&mut self, deadline: Duration) -> Result<(), Failure> {
        if self.ready || self.child.is_none() {
            return Err(UNAVAILABLE.into());
        }
        if !matches!(
            self.output.recv_timeout(deadline),
            Ok(Frame::Ready { protocol: 1 })
        ) {
            self.stop();
            return Err(UNAVAILABLE.into());
        }
        self.ready = true;
        Ok(())
    }
    fn stop(&mut self) {
        self.ready = false;
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    fn send(
        &mut self,
        payload: Value,
        cancel: &AtomicBool,
        fuse: Duration,
    ) -> Result<String, Failure> {
        if !self.ready || self.child.is_none() || cancel.load(Ordering::Acquire) {
            return Err(UNAVAILABLE.into());
        }
        let id = self.next + 1;
        let mut msg =
            serde_json::to_vec(&json!({"id":id,"payload":payload})).map_err(|_| UNAVAILABLE)?;
        if msg.len() >= 8192 {
            return Err(Failure::Reply("输入超出测试中继边界。"));
        }
        msg.push(b'\n');
        let end = Instant::now() + fuse;
        self.next = id;
        if self
            .input
            .write_all(&msg)
            .and_then(|_| self.input.flush())
            .is_ok()
        {
            while !cancel.load(Ordering::Acquire) {
                let left = end.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    break;
                }
                match self
                    .output
                    .recv_timeout(left.min(Duration::from_millis(12)))
                {
                    Ok(Frame::Done { id: got, raw })
                        if got == id
                            && raw.len() <= 128
                            && !cancel.load(Ordering::Acquire)
                            && Instant::now() < end =>
                    {
                        return Ok(raw)
                    }
                    Ok(Frame::Error { id: got }) if got == id => break,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    _ => break,
                }
            }
        }
        // Cancel/timeout/incorrect sequence: tear down only our child. No reconnect,
        // backlog, retry or automatic revival, including when an old answer arrives later.
        self.stop();
        Err(CLOSED.into())
    }
}
impl Drop for Link {
    fn drop(&mut self) {
        self.stop();
    }
}

struct WindowPilot(Mutex<Link>);
impl Backend for WindowPilot {
    fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
        Err(UNAVAILABLE.into())
    }
    fn run(
        &self,
        _: &ChatRequest,
        _: &AtomicBool,
        _: &mut dyn FnMut(&str),
    ) -> Result<ChatDoneMeta, Failure> {
        Err(UNAVAILABLE.into())
    }
    fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> {
        Err(UNAVAILABLE.into())
    }
    fn decide_motion(
        &self,
        req: &ChatRequest,
        system: &str,
        schema: &Value,
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(&str),
    ) -> Result<ChatDoneMeta, Failure> {
        if req.max_tokens != 16
            || req.messages.len() != 1
            || req.messages[0].role != "user"
            || !req.scene.is_empty()
            || !req.memories.is_empty()
            || req.summary.is_some()
            || schema["properties"]["action"]["enum"] != json!(["ignore", "glance"])
        {
            return Err(UNAVAILABLE.into());
        }
        let payload = motion_payload(req, system, schema);
        // A simultaneous observation is not grounds to queue a future reaction.
        let raw = self
            .0
            .try_lock()
            .map_err(|_| UNAVAILABLE)?
            .send(payload, cancel, FUSE)?;
        if cancel.load(Ordering::Acquire) {
            return Err(CLOSED.into());
        }
        emit(&raw);
        Ok(Default::default())
    }
}

pub fn window_check_backend(alias: String) -> Result<Arc<dyn Backend>, &'static str> {
    if !valid(&alias) {
        return Err("无效的测试机别名。");
    }
    let src = include_str!("../../../tools/jetson-chat/window_pilot.py").replace("\r\n", "\n");
    let program = format!("python3 -I -B -u -c '{}'", src.replace('\'', "'\\''"));
    let exe = PathBuf::from(env::var_os("SystemRoot").ok_or(UNAVAILABLE)?)
        .join(r"System32\OpenSSH\ssh.exe");
    let mut cmd = Command::new(exe);
    cmd.args([
        "-T",
        "-oBatchMode=yes",
        "-oStrictHostKeyChecking=yes",
        "-oConnectTimeout=6",
        "-oClearAllForwardings=yes",
        "-oForwardAgent=no",
        "-oForwardX11=no",
        "-oServerAliveInterval=5",
        "-oServerAliveCountMax=2",
        &alias,
        &program,
    ]);
    let start = Instant::now();
    let mut link = Link::start(cmd).map_err(|_| UNAVAILABLE)?;
    // Only this opt-in hidden verifier waits, before it even creates the synthetic HWND.
    // No model inference is used to warm or predict an observation.
    link.warm(Duration::from_secs(12))
        .map_err(|_| UNAVAILABLE)?;
    eprintln!(
        "dedicated window decision transport ready: one SSH session, {} ms before any observation",
        start.elapsed().as_millis()
    );
    Ok(Arc::new(WindowPilot(Mutex::new(link))))
}

#[cfg(test)]
mod tests {
    use super::*;
    // A real, isolated child process on the same stdio path as ssh; no network or model.
    fn fixture(mode: &str) -> Link {
        let script = r#"import sys,json,time
print(json.dumps({"event":"ready","protocol":1}),flush=True)
for i,line in enumerate(sys.stdin,1):
    req=json.loads(line)
    if req["id"]!=i: break
    mode=sys.argv[1]
    if mode=="slow":time.sleep(2)
    if mode=="oversize":print("x"*1025,flush=True);break
    print(json.dumps({"event":"done","id":i+(1 if mode=="crossed" else 0),"raw":json.dumps({"action":"ignore" if i==1 else "glance"})}),flush=True)
"#;
        let mut c = Command::new("python");
        c.args(["-I", "-B", "-u", "-c", script, mode]);
        Link::start(c).unwrap()
    }
    const SAFE: Duration = Duration::from_secs(4);
    #[test]
    fn no_early_inference_and_two_separate_answers_on_one_link() {
        let cancel = AtomicBool::new(false);
        let mut l = fixture("ok");
        assert!(l.send(json!({}), &cancel, SAFE).is_err());
        assert_eq!(l.next, 0);
        l.warm(SAFE).unwrap();
        assert_eq!(l.next, 0);
        let ch = l.child.as_ref().unwrap().id();
        for (n, expected) in [(1, "ignore"), (2, "glance")] {
            let raw = l.send(json!({}), &cancel, SAFE).unwrap();
            assert_eq!(
                serde_json::from_str::<Value>(&raw).unwrap()["action"],
                expected
            );
            assert_eq!(l.next, n);
        }
        assert_eq!(l.child.as_ref().unwrap().id(), ch);
    }
    #[test]
    fn expired_or_crossed_results_cannot_rearm_or_replay() {
        let cancel = AtomicBool::new(false);
        for mode in ["slow", "crossed", "oversize"] {
            let mut l = fixture(mode);
            l.warm(SAFE).unwrap();
            let fuse = if mode == "slow" {
                Duration::from_millis(75)
            } else {
                SAFE
            };
            assert!(l.send(json!({}), &cancel, fuse).is_err());
            assert!(!l.ready && l.child.is_none());
            assert!(l.send(json!({}), &cancel, SAFE).is_err());
            assert_eq!(l.next, 1);
        }
    }
    #[test]
    fn cancelled_inflight_request_closes_only_the_owned_channel() {
        let mut l = fixture("slow");
        l.warm(SAFE).unwrap();
        let flag = Arc::new(AtomicBool::new(false));
        let f = flag.clone();
        let set = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(90));
            f.store(true, Ordering::Release)
        });
        assert!(l.send(json!({}), &flag, SAFE).is_err());
        set.join().unwrap();
        assert!(l.child.is_none() && !l.ready);
        assert_eq!(l.next, 1);
    }
}
