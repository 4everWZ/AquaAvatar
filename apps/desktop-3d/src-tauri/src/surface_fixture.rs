//! Debug acceptance transport. The native process inherits two anonymous pipes from the
//! non-input desktop test launcher. No path, executable, port or window handle is accepted from the WebView.
use serde_json::Value;
use std::sync::{mpsc, OnceLock};
use std::time::Duration;
use tauri::WebviewWindow;
type Job = (Vec<u8>, mpsc::SyncSender<Result<Value, String>>);
static SENDER: OnceLock<mpsc::SyncSender<Job>> = OnceLock::new();
const WIRE: usize = 58768;
const SWEPT_WIRE: usize = 12 + 2 * WIRE;
fn permitted() -> bool {
    cfg!(debug_assertions)
        && super::ledge_fixture::enabled()
        && super::bubble_edge::host::on_named_non_input_scratch_desktop()
        && std::env::args().any(|v| v == "--with-forearm-surface-pipe")
}
pub(crate) fn ready() -> bool {
    permitted() && SENDER.get().is_some()
}
#[cfg(windows)]
pub(crate) fn initialize() {
    use std::{
        fs::File,
        io::{BufRead, BufReader, Read, Write},
        os::windows::io::FromRawHandle,
    };
    use windows_sys::Win32::{
        Foundation::{SetHandleInformation, HANDLE_FLAG_INHERIT},
        Storage::FileSystem::{GetFileType, FILE_TYPE_PIPE},
    };
    if !permitted() {
        return;
    }
    let get = |key| {
        std::env::var(key)
            .ok()?
            .parse::<usize>()
            .ok()
            .filter(|&x| x > 3 && x != usize::MAX)
    };
    let (Some(r), Some(w)) = (
        get("AQUA_VERIFY_SURFACE_INPUT"),
        get("AQUA_VERIFY_SURFACE_OUTPUT"),
    ) else {
        return;
    };
    if r == w {
        return;
    }
    let hs = [r as *mut core::ffi::c_void, w as *mut core::ffi::c_void];
    if !hs.iter().all(|&h| unsafe {
        GetFileType(h) == FILE_TYPE_PIPE && SetHandleInformation(h, HANDLE_FLAG_INHERIT, 0) != 0
    }) {
        return;
    }
    // Validated private handles are owned by this process. Do not let later WebView helper processes inherit them.
    let mut input = BufReader::new(unsafe { File::from_raw_handle(hs[0]) });
    let mut output = unsafe { File::from_raw_handle(hs[1]) };
    let (tx, rx) = mpsc::sync_channel::<Job>(1);
    if SENDER.set(tx).is_err() {
        return;
    }
    std::thread::spawn(move || {
        while let Ok((body, respond)) = rx.recv() {
            let result = (|| -> Result<Value, String> {
                output
                    .write_all(&body)
                    .and_then(|_| output.flush())
                    .map_err(|_| "局部表面证书通道已关闭。")?;
                let mut line = Vec::new();
                (&mut input)
                    .take(32769)
                    .read_until(b'\n', &mut line)
                    .map_err(|_| "局部表面证书回执失败。")?;
                if line.len() > 32768 || line.last() != Some(&b'\n') {
                    return Err("局部表面证书回执不完整。".into());
                }
                serde_json::from_slice(&line).map_err(|_| "局部表面证书回执无效。".into())
            })();
            let failed = result.is_err();
            let _ = respond.send(result);
            if failed {
                break;
            }
        }
    });
}
#[cfg(not(windows))]
pub(crate) fn initialize() {}
fn valid_frame(body: &[u8]) -> bool {
    body.len() == WIRE
        && body[..4] == *b"AQF3"
        && u32::from_le_bytes(body[4..8].try_into().unwrap()) == 1
        && u32::from_le_bytes(body[8..12].try_into().unwrap()) as usize == WIRE - 12
}
fn valid_swept_frame(body: &[u8]) -> bool {
    body.len() == SWEPT_WIRE
        && body[..4] == *b"AQFS"
        && u32::from_le_bytes(body[4..8].try_into().unwrap()) == 1
        && u32::from_le_bytes(body[8..12].try_into().unwrap()) as usize == SWEPT_WIRE - 12
        && valid_frame(&body[12..12 + WIRE])
        && valid_frame(&body[12 + WIRE..])
}
async fn ask_worker(body: Vec<u8>) -> Result<Value, String> {
    let tx = SENDER.get().ok_or("表面证书未开启。")?;
    let (reply, rx) = mpsc::sync_channel(1);
    tx.try_send((body, reply))
        .map_err(|_| "表面证书忙或已关闭。")?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_millis(60)))
        .await
        .map_err(|_| "表面证书任务已结束。")?
        .map_err(|_| "表面证书已超时。")?
}
#[tauri::command]
pub(crate) async fn verify_ledge_surface(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<Value, String> {
    if window.label() != "main" || !ready() {
        return Err("表面证书仅限本机隔离验收。".into());
    }
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("需要当前帧的二进制观测。".into());
    };
    if !valid_frame(body) {
        return Err("当前帧观测长度或版本错误。".into());
    }
    ask_worker(body.clone()).await
}

#[tauri::command]
pub(crate) async fn verify_ledge_swept_surface(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<Value, String> {
    if window.label() != "main" || !ready() {
        return Err("扫掠证书仅限本机隔离验收。".into());
    }
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("需要相邻帧的二进制观测。".into());
    };
    if !valid_swept_frame(body) {
        return Err("相邻帧观测长度或版本错误。".into());
    }
    ask_worker(body.clone()).await
}
