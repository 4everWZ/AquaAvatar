//! Independent compact/expanded conversation window, adapted from alpha.15.
//! Chat, memory and drafts remain owned by the shared personal Chat session.
use super::DesktopHostState;
use serde_json::{json, Value};
use tauri::{
    webview::{NewWindowResponse, PermissionResponse},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

// Private cadence trial only: no external windows, no additional normal-mode polling.
static IDLE_TRANSITIONS: std::sync::Mutex<(u64,u32)> = std::sync::Mutex::new((0,0));
pub(super) fn idle_trial(app:&AppHandle)->bool {
    super::desktop::idle_resource_trial() && app.state::<DesktopHostState>().preview_air_ball
}
fn idle_monitor(app:&AppHandle)->bool{idle_trial(app)||app.state::<DesktopHostState>().ordinary_idle_profile}
fn idle_changed(app:&AppHandle, delta:i8) {
    if let Ok(mut s)=IDLE_TRANSITIONS.lock(){
        s.0=s.0.saturating_add(1);
        if delta>0 {s.1=s.1.saturating_add(1);}
        else if delta<0 {s.1=s.1.saturating_sub(1);}
    }
    let _=app.emit_to("main","aqua:idle-interaction-changed",());
}
pub(super) struct IdleTransition(Option<AppHandle>);
impl Drop for IdleTransition {
    fn drop(&mut self){if let Some(app)=self.0.as_ref(){idle_changed(app,-1);}}
}
pub(super) fn idle_transition(app:&AppHandle, changes:bool)->IdleTransition {
    if changes&&idle_monitor(app){idle_changed(app,1);IdleTransition(Some(app.clone()))}
    else {IdleTransition(None)}
}
pub(super) fn idle_window_changed(app:&AppHandle){if idle_monitor(app){idle_changed(app,0);}}
pub(super) fn idle_interaction(app:&AppHandle)->Option<bool>{
    if !idle_monitor(app){return None;}
    let state=app.state::<DesktopHostState>();
    if state.ordinary_idle_profile{
        super::desktop::ordinary_idle_epoch(&state)?;
        if state.chat.desktop_idle_busy()?||state.readback.idle_busy()?{return Some(true);}
    }
    let before=*IDLE_TRANSITIONS.lock().ok()?;
    if before.1!=0{return Some(true);}
    // Only the application's own registered conversation window.
    let visible=match app.get_webview_window("bubble"){
        Some(w)=>w.is_visible().ok()?&&!w.is_minimized().ok()?,
        None=>!super::bubble_edge::host::idle_absence(&app.state::<DesktopHostState>())?.0,
    };
    let edge=super::bubble_edge::host::idle_busy(&app.state::<DesktopHostState>())?;
    let after=*IDLE_TRANSITIONS.lock().ok()?;
    Some(before!=after||visible||edge)
}

const COMPACT: (f64, f64) = (310., 154.);
const EXPANDED: (f64, f64) = (380., 480.);

fn layout(bubble: &WebviewWindow, owner: &WebviewWindow, expanded: bool) -> Result<(), String> {
    let monitor = owner
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or(owner.primary_monitor().map_err(|e| e.to_string())?)
        .ok_or("无法定位显示器。")?;
    let area = monitor.work_area();
    let pos = owner.outer_position().map_err(|e| e.to_string())?;
    let owner_size = owner.outer_size().map_err(|e| e.to_string())?;
    let unit = monitor.scale_factor();
    let (width, height) = if expanded { EXPANDED } else { COMPACT };
    let (aw, ah) = (area.size.width as i32, area.size.height as i32);
    let scale = unit.min(aw as f64 / width).min(ah as f64 / height);
    let (w, h) = (
        (width * scale).round() as i32,
        (height * scale).round() as i32,
    );
    let gap = (14. * unit).round() as i32;
    let (ow, oh) = (owner_size.width as i32, owner_size.height as i32);
    let (x0, y0) = (area.position.x, area.position.y);
    let top = (pos.x + (ow - w) / 2, pos.y - h - gap, "down");
    let bottom = (pos.x + (ow - w) / 2, pos.y + oh + gap, "up");
    let side_y = if expanded {
        pos.y + oh - h
    } else {
        pos.y + oh / 3 - h / 3
    };
    let left = (pos.x - w - gap, side_y, "right");
    let right = (pos.x + ow + gap, side_y, "left");
    let candidates = if expanded {
        [left, right, top, bottom]
    } else {
        [top, left, right, bottom]
    };
    // Prefer the old layout order; if clamping is necessary, minimize overlap.
    let mut best = (0, 0, "down", i64::MAX);
    for (x, y, side) in candidates {
        let x = x.clamp(x0, (x0 + aw - w).max(x0));
        let y = y.clamp(y0, (y0 + ah - h).max(y0));
        let overlap_x = ((x + w).min(pos.x + ow) - x.max(pos.x)).max(0);
        let overlap_y = ((y + h).min(pos.y + oh) - y.max(pos.y)).max(0);
        let overlap = i64::from(overlap_x) * i64::from(overlap_y);
        if overlap < best.3 {
            best = (x, y, side, overlap);
        }
    }
    bubble
        .set_size(PhysicalSize::new(w as u32, h as u32))
        .map_err(|e| e.to_string())?;
    bubble
        .set_position(PhysicalPosition::new(best.0, best.1))
        .map_err(|e| e.to_string())?;
    let _ = bubble.eval(format!("document.documentElement.dataset.tip='{}'", best.2));
    Ok(())
}

#[tauri::command]
pub async fn desktop_bubble(app: AppHandle, action: String) -> Result<(), String> {
    if matches!(action.as_str(),"chat-open"|"chat"|"compact"|"expanded"|"settings"){app.state::<DesktopHostState>().chat.cancel_air_ball(1);}
    let _idle=idle_transition(&app,!matches!(action.as_str(),"follow"|"ready"));
    let existing = app.get_webview_window("bubble");
    let verifying = super::desktop::verifying();
    if action=="chat-open" {
        if let Some(window)=existing.as_ref(){
            // Focus the same conversation without toggling its window or discarding the current draft.
            app.emit_to("bubble", "aqua:bubble-activate-chat", ()).map_err(|e|e.to_string())?;
            if !verifying || idle_trial(&app) || app.state::<DesktopHostState>().idle_package_observer {
                window.show().map_err(|e|e.to_string())?;
                if !verifying {window.set_focus().map_err(|e|e.to_string())?;}
            }
            return Ok(());
        }
    }
    if action == "close"
        || (action == "chat"
            && existing
                .as_ref()
                .is_some_and(|window| verifying || window.is_visible().unwrap_or(false)))
    {
        super::bubble_edge::host::close(&app.state::<DesktopHostState>());
        app.state::<DesktopHostState>().chat.revoke_voice();
        super::readback::revoke(&app,&app.state::<DesktopHostState>());
        if let Some(window) = existing {
            window.destroy().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    if action == "ready" {
        // Initial page load may finish while a close request is in flight.
        if let Some(window) = existing {
            if let Some(owner) = app.get_webview_window("main") {
                let size = window.inner_size().map_err(|e| e.to_string())?;
                layout(&window, &owner, size.height > size.width)?;
            }
            if !verifying {
                window.set_focus().map_err(|e| e.to_string())?;
            }
        }
        return Ok(());
    }
    let owner = app.get_webview_window("main").ok_or("桌宠窗口不可用。")?;
    if action == "follow" {
        if super::bubble_edge::host::freeze_follow(&app.state::<DesktopHostState>()){return Ok(());}
        if let Some(window) = existing {
            let size = window.inner_size().map_err(|e| e.to_string())?;
            return layout(&window, &owner, size.height > size.width);
        }
        return Ok(());
    }
    let (expanded, tab) = match action.as_str() {
        "chat" | "chat-open" | "compact" => (false, "chat"),
        "details" => (true, "chat"),
        "settings" => (true, "settings"),
        _ => return Err("未知的气泡操作。".into()),
    };
    if !verifying && !owner.is_visible().map_err(|e| e.to_string())? {
        return Err("桌宠已隐藏。".into());
    }
    let mode = if expanded { "expanded" } else { "compact" };
    let (w, h) = if expanded { EXPANDED } else { COMPACT };
    let window = if let Some(window) = existing {
        window
    } else {
        let bubble = WebviewWindowBuilder::new(
            &app,
            "bubble",
            WebviewUrl::App(
                format!("apps/desktop-3d/src/bubble.html?mode={mode}&tab={tab}").into(),
            ),
        )
        .title("Aqua · 对话")
        .inner_size(w, h)
        .visible(false)
        .focused(false)
        .focusable(!verifying)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .disable_drag_drop_handler()
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_navigation(|url| {
            url.scheme() == "http"
                && url.host_str() == Some("tauri.localhost")
                && url.port().is_none()
                && url.path() == "/apps/desktop-3d/src/bubble.html"
        })
        .build()
        .map_err(|e| e.to_string())?;
        super::bubble_edge::host::bind(&app,&bubble)?;
        bubble
    };
    // Resizing to compact ends the grant; expanding never starts one.
    super::bubble_edge::host::mode(&app.state::<DesktopHostState>(), expanded);
    layout(&window, &owner, expanded)?;
    window
        .emit(
            "aqua:bubble-view",
            json!({ "expanded": expanded, "tab": tab }),
        )
        .map_err(|e| e.to_string())?;
    if !verifying || super::bubble_edge::host::private_test_desktop() || super::desktop::packaged_air_ball_check() || super::desktop::packaged_body_check() || super::desktop::packaged_own_desk_check() || (app.state::<DesktopHostState>().preview_air_ball&&super::desktop::packaged_memory_edit_check()) || idle_trial(&app) || app.state::<DesktopHostState>().idle_package_observer { window.show().map_err(|e|e.to_string())?; }
    if !verifying { window.set_focus().map_err(|e| e.to_string())?; }
    Ok(())
}

#[tauri::command]
pub fn bubble_voice_open(window:WebviewWindow,state:State<'_,DesktopHostState>)->Result<u64,String>{
    if window.label()!="bubble"{return Err("只可在个人气泡中发送语音。".into());}
    let _idle=idle_transition(window.app_handle(),true);
    let result=state.chat.open_voice();
    if super::desktop::voice_check(){println!("voice check: open {result:?}");}
    result
}

#[tauri::command]
pub fn bubble_transcription_open(window:WebviewWindow,state:State<'_,DesktopHostState>)->Result<u64,String>{
    if window.label()!="bubble"{return Err("需要个人气泡。".into());}
    let _idle=idle_transition(window.app_handle(),true);
    state.chat.open_transcription()
}

#[tauri::command]
pub async fn bubble_transcription_read(window:WebviewWindow,token:u64,pcm:String)->Result<String,String>{
    if window.label()!="bubble"{return Err("需要个人气泡。".into());}
    let app=window.app_handle().clone();
    let _idle=idle_transition(&app,true);let app=app.clone();
    tauri::async_runtime::spawn_blocking(move ||app.state::<DesktopHostState>().chat.transcribe_voice(token,pcm)).await.map_err(|_|"转写中断。")?
}

#[tauri::command]
pub async fn bubble_voice_render(window:WebviewWindow,token:u64,pcm:String)->Result<aqua_companion::chat::VoiceClip,String>{
    if window.label()!="bubble"{return Err("需要个人气泡。".into());}
    let app=window.app_handle().clone();
    let _idle=idle_transition(&app,true);let app=app.clone();
    let result=tauri::async_runtime::spawn_blocking(move ||app.state::<DesktopHostState>().chat.render_voice(token,pcm)).await.map_err(|_|"语音任务中断。")?;
    if super::desktop::voice_check(){println!("voice check: render {token} (24 kHz samples, model output tokens of 192): {:?}",result.as_ref().map(|r|(r.samples,r.output_tokens)));}
    result
}

#[tauri::command]
pub async fn bubble_voice_fixture(window:WebviewWindow,fixture:String)->Result<Vec<u8>,String>{
    if !super::desktop::voice_check() || window.label()!="bubble"{return Err("仅可用于隔离的合成验收。".into());}
    tauri::async_runtime::spawn_blocking(move || {
        use std::{process::{Command,Stdio},os::windows::process::CommandExt};
        let mut cmd=match fixture.as_str() {
            "en-arithmetic"=>{
                let mut c=Command::new("ffmpeg");c.args(["-hide_banner","-nostdin","-loglevel","error","-f","lavfi","-i",
                    "flite=text=What is two plus four? Answer only with the number.:voice=slt","-t","10","-ar","16000","-ac","1","-f","s16le","-"]);c
            },
            "zh-tea"=>{
                // Fixed offline Huihui -> memory stream, never the user's default audio output.
                let mut c=Command::new("powershell.exe");c.args(["-NoLogo","-NoProfile","-NonInteractive","-Command",r#"
                    $ErrorActionPreference='Stop'; $s=New-Object -ComObject SAPI.SpMemoryStream
                    $f=New-Object -ComObject SAPI.SpAudioFormat; $f.Type=18; $s.Format=$f
                    $v=New-Object -ComObject SAPI.SpVoice; $v.AudioOutputStream=$s
                    $t=New-Object -ComObject SAPI.SpObjectToken
                    $t.SetId('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\MSTTS_V110_zhCN_HuihuiM')
                    $v.Voice=$t; [void]$v.Speak('我去泡茶，你想喝什么？')
                    $b=[byte[]]$s.GetData(); [Console]::OpenStandardOutput().Write($b,0,$b.Length)
                "#]);c
            },
            _=>return Err("未知的合成验收样本。".into()),
        };
        let r=cmd.creation_flags(0x08000000).stdin(Stdio::null()).output().map_err(|_|"缺少本机合成验收工具。")?;
        if r.status.success() && !r.stdout.is_empty() && r.stdout.len()<=320_000{Ok(r.stdout)}else{Err("未生成合成录音。".into())}
    }).await.map_err(|_|"合成录音失败。")?
}

#[tauri::command]
pub fn bubble_voice_finish(window:WebviewWindow,state:State<'_,DesktopHostState>,token:u64,presented:usize,text_shown:bool)->Result<(),String>{
    if window.label()!="bubble"{return Err("需要个人气泡。".into());}
    let _idle=idle_transition(window.app_handle(),true);
    let result=state.chat.finish_voice(token,presented,text_shown);
    if super::desktop::voice_check(){println!("voice check: ack {token} {presented}: {result:?}");}
    result
}

#[tauri::command]
pub fn desktop_bubble_data(
    window: WebviewWindow,
    state: State<'_, DesktopHostState>,
    action: String,
    text: Option<String>,
    memory_id: Option<u64>,
    expected_text: Option<String>,
) -> Result<Value, String> {
    if window.label() != "bubble" {
        return Err("记忆和对话编辑需要个人会话窗口。".into());
    }
    if action == "draft" {
        return state.chat.draft(1, text).map(|value| json!(value));
    }
    let text = text.as_deref().unwrap_or("");
    let snapshot = match action.as_str() {
        "stop" | "clear" | "probe" | "compact" => state.chat.action(1, &action, text)?,
        "memory_add" => state.chat.memory_action(1, "add", text, None)?,
        "memory_edit" => state.chat.memory_edit(1,memory_id.ok_or("缺少记忆编号。")?,expected_text.as_deref().ok_or("缺少编辑时的原记忆内容。")?,text)?,
        "memory_delete" => state.chat.memory_action(1, "delete", "", memory_id)?,
        "memory_clear" => state.chat.memory_action(1, "clear", "", None)?,
        _ => return Err("未知的对话操作。".into()),
    };
    serde_json::to_value(snapshot).map_err(|e| e.to_string())
}
