//! Windows OpenSSH is the only network client. The WebView cannot choose
//! a command, machine, endpoint or session identifier.
use super::chat::{Backend, Failure, Message};
use serde::Deserialize;
use serde_json::json;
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

const LOST: &str = "未能连接 Jetson，请检查设备和 SSH 配置。";
const BROKEN: &str = "回复连接中断，已保留收到的内容。";
const REMOTE: &str = "docker exec -i aqua-companion python3 -u /opt/aqua/stream.py";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Jetson {
    host: String,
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
    let raw = fs::read(path).ok()?;
    let device: Jetson = serde_json::from_slice(&raw).ok()?;
    valid(&device.host).then(|| Arc::new(device) as Arc<dyn Backend>)
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Packet {
    Ready(u8),
    Delta(String),
    Done(bool),
    Error(String),
}

fn accept(line: &str, probe: bool, emit: &mut dyn FnMut(&str)) -> Result<bool, Failure> {
    match serde_json::from_str::<Packet>(line) {
        Ok(Packet::Ready(1)) if probe => Ok(true),
        Ok(Packet::Done(true)) if !probe => Ok(true),
        Ok(Packet::Delta(text)) if !probe => {
            emit(&text);
            Ok(false)
        }
        Ok(Packet::Error(code)) if !probe => Err(match code.as_str() {
            "limit" => Failure::Reply("本次回复达到长度上限，已保留片段。"),
            "context" => Failure::Reply("超出模型上下文，请缩短消息或清空对话后重试。"),
            "incomplete" => Failure::Offline(BROKEN),
            _ => Failure::Offline("Jetson 模型暂不可用，请稍后重新连接。"),
        }),
        _ => Err(if probe { LOST } else { BROKEN }.into()),
    }
}

impl Backend for Jetson {
    fn run(
        &self,
        messages: &[Message],
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(&str),
    ) -> Result<(), Failure> {
        let system = PathBuf::from(env::var_os("SystemRoot").ok_or(LOST)?);
        let mut request = json!({"version":1,"watch":true,"messages":messages}).to_string();
        request.push('\n');
        let probe = messages.is_empty();
        let deadline = Instant::now() + Duration::from_secs(if probe { 12 } else { 60 });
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
                REMOTE,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| LOST)?;
        let mut input = child.stdin.take().expect("piped stdin");
        let output = child.stdout.take().expect("piped stdout");
        let (tx, rx) = mpsc::sync_channel(16);
        // Bound both data in flight and total bytes from the device. Hold
        // stdin open until the reader exits to signal a live client.
        let reader = thread::Builder::new()
            .name("aqua-ssh".into())
            .spawn(move || {
                if input.write_all(request.as_bytes()).is_err() {
                    return;
                }
                for line in BufReader::new(output.take(256 * 1024)).lines() {
                    let Ok(line) = line else { break };
                    if tx.send(line).is_err() {
                        break;
                    }
                }
            });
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
                        if accept(&line, probe, emit)? {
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
        result
    }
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
    fn only_the_expected_stream_can_finish_and_device_errors_stay_private() {
        assert_eq!(accept(r#"{"ready":1}"#, true, &mut |_| panic!()), Ok(true));
        for bad in [
            r#"{"ready":1}"#,
            r#"{"done":false}"#,
            r#"{"error":"private"}"#,
            "private",
            r#"{"delta":"private","done":true}"#,
        ] {
            let err = accept(bad, false, &mut |_| panic!()).unwrap_err();
            assert!(!format!("{err:?}").contains("private"));
        }
        assert!(matches!(
            accept(r#"{"error":"limit"}"#, false, &mut |_| panic!()),
            Err(Failure::Reply(_))
        ));
        let mut s = String::new();
        assert_eq!(
            accept(r#"{"delta":"你好"}"#, false, &mut |x| s.push_str(x)),
            Ok(false)
        );
        assert_eq!(s, "你好");
        assert_eq!(
            accept(r#"{"done":true}"#, false, &mut |_| panic!()),
            Ok(true)
        );
        assert!(accept(r#"{"done":true}"#, true, &mut |_| panic!()).is_err());
    }
}
