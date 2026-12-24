use std::path::PathBuf;

#[cfg(feature = "desktop-tauri")]
pub(crate) const PREVIEW_ID: &str = "local.aqua.desktop3d.preview";

fn model_path(form: &str) -> Result<PathBuf, String> {
    let file = match form {
        "chibi" => "chibi_v1/aqua_chibi_v1.glb",
        "mature" => "mature_v1/aqua_mature_v1.glb",
        _ => return Err("不支持此形态。".into()),
    };
    Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../.local/models")
        .join(file))
}

// The host owns physical coordinates, including monitors left of the primary display.
fn placement(
    origin: [i32; 2],
    area: [u32; 2],
    size: [u32; 2],
    current: [i32; 2],
    target: Option<[f64; 2]>,
) -> Result<([i32; 2], [f64; 2]), String> {
    let mut xy = current;
    let mut normalized = [0.; 2];
    for axis in 0..2 {
        let span = f64::from(area[axis].saturating_sub(size[axis]));
        if let Some(goal) = target {
            if !(0.0..=1.0).contains(&goal[axis]) {
                return Err("目标超出工作区。".into());
            }
            xy[axis] = (f64::from(origin[axis]) + goal[axis] * span).round() as i32;
        }
        if span > 0. {
            normalized[axis] =
                ((f64::from(xy[axis]) - f64::from(origin[axis])) / span).clamp(0., 1.);
        }
    }
    Ok((xy, normalized))
}

#[cfg(feature = "desktop-tauri")]
use super::*;
#[cfg(feature = "desktop-tauri")]
use std::sync::atomic::Ordering;
#[cfg(feature = "desktop-tauri")]
use tauri::{Emitter, Manager, State, Window};

#[cfg(feature = "desktop-tauri")]
use aqua_companion::{
    autonomy::{Attention, AutonomyContext, MotionOutcome, PointerCue},
    care_perception::CareContext,
};

#[cfg(feature = "desktop-tauri")]
#[derive(Clone, Copy, Default)]
pub struct Control {
    generation: u64,
    visible: bool,
    allowed: bool,
    jetson: bool,
    lively: Option<bool>,
    blocked: bool,
    context: Option<CareContext>,
}

#[cfg(feature = "desktop-tauri")]
impl Control {
    fn enabled(&self) -> bool {
        self.visible && self.allowed && !self.blocked
    }
    fn observation(self, point: [f64; 2]) -> AutonomyContext {
        AutonomyContext {
            point,
            visible: self.visible,
            allow_motion: self.enabled(),
            attention: match self.context {
                Some(c) if c.sustained_typing => Attention::Focused,
                Some(_) => Attention::Free,
                None => Attention::Unknown,
            },
            fullscreen: self.context.is_some_and(|c| c.fullscreen),
            category: self.context.map(|c| c.category),
            pointer: None,
        }
    }
}

#[cfg(feature = "desktop-tauri")]
pub(crate) fn edge_allowed(state:&DesktopHostState)->bool{
    state.control.lock().is_ok_and(|ctl|ctl.visible && !ctl.blocked && !ctl.context.is_some_and(|c|c.fullscreen))
}

#[cfg(feature = "desktop-tauri")]
pub(crate) fn readback_allowed(state:&DesktopHostState)->bool{
    // Position lock is independent of speech. A hidden/paused or privacy-blocked owner is not.
    state.control.lock().is_ok_and(|ctl|ctl.visible && !ctl.blocked)
}

#[cfg(feature = "desktop-tauri")]
pub fn observe(
    state: &DesktopHostState,
    event: CareSignalResponse,
    blocked: bool,
) -> Result<(), String> {
    let mut control = state.control.lock().map_err(|_| "无法更新桌面授权。")?;
    if event.is_some() || blocked != control.blocked {
        state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    }
    control.blocked = blocked;
    if let Some(change) = event {
        control.context = change.context;
    }
    if blocked {
        state.chat.revoke_voice();
        control.context = None;
        state.chat.cancel_autonomy(1)?;
    }
    Ok(())
}

#[cfg(feature = "desktop-tauri")]
pub(crate) fn verifying() -> bool {
    toy_check() || super::bubble_edge::host::check() || super::window_edge_fixture::enabled() || readback_check() || voice_check() || image_check() || std::env::args().any(|a| {
        matches!(
            a.as_str(),
            "--verify-desktop" | "--verify-jetson" | "--verify-roam" | "--verify-poses" | "--verify-actions"
        )
    })
}

#[cfg(feature = "desktop-tauri")]
fn toy_check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a|a=="--verify-toy-play")
}
#[cfg(feature = "desktop-tauri")]
fn leaf_hold_check()->bool{toy_check() && std::env::args().any(|a|a=="--with-leaf-hold") && super::bubble_edge::host::private_test_desktop() && packaged_models().is_none()}
#[cfg(feature = "desktop-tauri")]
fn air_ball_check()->bool{toy_check() && std::env::args().any(|a|a=="--with-air-ball") && super::bubble_edge::host::private_test_desktop() && packaged_models().is_none()}
#[cfg(feature = "desktop-tauri")]
fn packaged_preview_check(flag:&str)->bool{
    std::env::args().any(|a|a==flag) &&
        std::env::args().any(|a|a=="--require-isolated-preview") &&
        std::env::args().any(|a|a=="--verify-actions") &&
        packaged_models().is_some() && super::bubble_edge::host::on_named_scratch_desktop()
}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_air_ball_check()->bool{packaged_preview_check("--with-air-ball")}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_body_check()->bool{packaged_preview_check("--with-reading-body-tap")}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_editor_routing_check()->bool{
    packaged_preview_check("--with-editor-routing") && !std::env::args().any(|a|matches!(a.as_str(),"--with-air-ball"|"--with-reading-body-tap"|"--verify-toy-play"))
        && super::bubble_edge::host::on_named_non_input_scratch_desktop() && scratch_review_profile().is_some()
}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_own_desk_check()->bool{
    packaged_preview_check("--with-own-desk-check")&&packaged_editor_routing_check()&&scratch_review_profile().is_some()&&super::bubble_edge::host::on_named_non_input_scratch_desktop()
}

// Fixed in-memory classifier/reply for the existing isolated packaged desk replay.
// No user text, network, model or filesystem is accessed by this fixture.
#[cfg(feature = "desktop-tauri")]
fn desk_chat_check()->bool{packaged_own_desk_check()&&std::env::args().any(|a|a=="--with-own-desk-chat")}
#[cfg(feature = "desktop-tauri")]
static DESK_CHAT_ENTER: std::sync::atomic::AtomicUsize=std::sync::atomic::AtomicUsize::new(0);
#[cfg(feature = "desktop-tauri")]
static DESK_CHAT_RETURN: std::sync::atomic::AtomicUsize=std::sync::atomic::AtomicUsize::new(0);
#[cfg(feature = "desktop-tauri")]
fn desk_chat_fixture()->super::Chat{
    use aqua_companion::chat::{Backend,ChatDoneMeta,ChatRequest,CompactTurn,Failure,ProbeMeta};
    use std::sync::{Arc,atomic::{AtomicBool,Ordering}};
    struct Local;
    fn scenario(text:&str)->Option<(usize,&'static str,&'static str)>{match text{
        "小桌边歇会儿吧。"=>Some((1,"ready","desk_start")),
        "收起小桌吧。"=>Some((2,"active","desk_stop")),
        "再去小桌边歇一会儿吧。"=>Some((3,"ready","desk_start")),
        "现在可以再靠一下小桌吗？"=>Some((4,"ready","desk_start")),_=>None}}
    impl Backend for Local{
        fn accepts_desk_language(&self)->bool{true}
        fn probe(&self,_:&AtomicBool)->Result<ProbeMeta,Failure>{Ok(ProbeMeta{ctx_size:Some(4096),..Default::default()})}
        fn run(&self,req:&ChatRequest,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{
            // Real foreground requests prepend the current runtime directive to the user turn.
            // The fixture answers only one of its four exact synthetic utterances after that prefix.
            let message=req.messages.last().filter(|m|m.role=="user").ok_or(Failure::Reply("Missing fixture user turn"))?;
            let user=message.text.rsplit_once("\n\n").map_or(message.text.as_str(),|(_,text)|text);
            if scenario(user).is_none(){return Err(Failure::Reply("Unexpected fixture turn"));}
            emit("好呀。");Ok(ChatDoneMeta{life_invites:true,..Default::default()})
        }
        fn invite_with_desk_state(&self,text:&str,state:Option<&str>,_:&AtomicBool)->Option<String>{
            let (id,expected,action)=scenario(text)?;
            // Wrong native capability must fail the test, not generate a ticket.
            if state!=Some(expected){DESK_CHAT_ENTER.store(100+id,Ordering::Release);return None;}
            DESK_CHAT_ENTER.store(id,Ordering::Release);
            // A deliberately late classifier completion can survive caller-side cancellation.
            if id==3{std::thread::sleep(std::time::Duration::from_millis(1800));}
            DESK_CHAT_RETURN.store(id,Ordering::Release);Some(action.into())
        }
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{Err(Failure::Reply("not used"))}
    }
    super::Chat::new(Some(Arc::new(Local)),super::ChatStore::in_memory(),true,Arc::new(|_,_|{}))
}


// Only used by the already authorized in-memory two-HWND memory edit fixture.
// Reply describes the received ChatRequest cards, never guesses from user text.
#[cfg(feature = "desktop-tauri")]
fn memory_budget_fixture()->super::Chat {
    use aqua_companion::chat::{estimate_tokens, Backend, ChatDoneMeta, ChatRequest, CompactTurn, Failure, ProbeMeta};
    use std::sync::{Arc, atomic::{AtomicBool, Ordering}};
    struct Local;
    impl Backend for Local {
        fn probe(&self, _: &AtomicBool)->Result<ProbeMeta,Failure>{
            Ok(ProbeMeta{ctx_size:Some(4096),persona_tokens:Some(120),..Default::default()})
        }
        fn run(&self,req:&ChatRequest,cancel:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{
            if cancel.load(Ordering::Relaxed){return Err(Failure::Reply("隔离记忆验收已取消。"));}
            // Gate the four synthetic foreground turns. Their words do not
            // supply any reply identifiers or affect the receipt calculation.
            let message=req.messages.last().filter(|m|m.role=="user")
                .ok_or(Failure::Reply("隔离验收：缺少前台用户消息。"))?;
            let user=message.text.rsplit_once("\n\n").map_or(message.text.as_str(),|(_,text)|text);
            if !matches!(user,"琥珀天球 松木陀螺 绿色书签"|"早安呀"|"靛蓝纸鹤"|"绿色书签"){
                return Err(Failure::Reply("隔离验收：意外的前台请求。"));
            }
            let mem_tokens:usize=req.memories.iter().map(|s|estimate_tokens(s)+4).sum();
            // Use the same text estimator; this upper estimate includes scene and
            // six framing tokens for every individual message (conservative).
            let total=120+mem_tokens+estimate_tokens(&req.scene)
                +req.summary.as_deref().map_or(0,estimate_tokens)
                +req.messages.iter().map(|m|estimate_tokens(&m.text)+6).sum::<usize>()
                +req.max_tokens;
            if mem_tokens>1024||total>4096||req.max_tokens!=512{
                return Err(Failure::Reply("隔离验收：实际请求超出记忆或总窗口预算。"));
            }
            let mut ids=Vec::new();
            for text in &req.memories{
                let id=if text.starts_with("绿色书签，后来更喜欢在安静的下午阅读海洋故事。"){"GREEN"}
                    else{
                        let token=text.split_whitespace().next().unwrap_or("");
                        if token.len()!=5||!token.starts_with("MEM")||!token[3..].parse::<usize>().is_ok_and(|n|(1..=29).contains(&n)){
                            return Err(Failure::Reply("隔离验收：实际请求含意外记忆卡。"));
                        }
                        token
                    };
                ids.push(format!("{}:{}",id,text.chars().count()));
            }
            emit(&format!("记忆核对｜{}｜条数={}｜记忆估算={}｜总估算={}｜窗口=4096",
                if ids.is_empty(){"无".into()}else{ids.join(",")},req.memories.len(),mem_tokens,total));
            Ok(ChatDoneMeta::default())
        }
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{
            Err(Failure::Reply("隔离短对话验收不应压缩历史。"))
        }
    }
    super::Chat::new(Some(Arc::new(Local)),super::ChatStore::in_memory(),true,Arc::new(|_,_|{}))
}



#[cfg(feature = "desktop-tauri")]
fn packaged_texture_pixel_check()->bool{
    packaged_preview_check("--with-texture-pixels")&&scratch_review_profile().is_some()&&super::bubble_edge::host::on_named_non_input_scratch_desktop()&&
    !std::env::args().any(|a|matches!(a.as_str(),"--with-resource-check"|"--with-sampled-textures"|"--with-idle-30hz"|"--with-own-desk-check"|"--with-air-ball"|"--with-reading-body-tap"|"--with-editor-routing"))
}
#[cfg(feature = "desktop-tauri")]
fn packaged_resource_check()->bool{
    packaged_preview_check("--with-resource-check")&&scratch_review_profile().is_some()&&super::bubble_edge::host::on_named_non_input_scratch_desktop()&&
    !std::env::args().any(|a|matches!(a.as_str(),"--with-own-desk-check"|"--with-air-ball"|"--with-reading-body-tap"|"--with-editor-routing"))
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn idle_resource_trial()->bool {packaged_resource_check()&&std::env::args().any(|a|a=="--with-idle-30hz")}
#[cfg(feature = "desktop-tauri")]
fn idle_lifecycle_trial()->bool{idle_resource_trial()&&std::env::args().any(|a|a=="--with-idle-lifecycle")}
#[cfg(feature = "desktop-tauri")]
fn idle_activity_trial()->bool {
    // Same isolated preview/scratch/non-input gate; only the five exact QA flags.
    idle_resource_trial() && std::env::args().any(|a|a=="--with-idle-activity")
        && std::env::args().skip(1).all(|a|matches!(a.as_str(),
            "--verify-actions"|"--require-isolated-preview"|"--with-resource-check"|
            "--with-idle-30hz"|"--with-idle-activity"))
}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_memory_edit_check()->bool{
    packaged_preview_check("--with-memory-edit")&&scratch_review_profile().is_some()
        && super::bubble_edge::host::on_named_non_input_scratch_desktop()
        && std::env::args().skip(1).all(|a|matches!(a.as_str(),"--verify-actions"|"--require-isolated-preview"|"--with-memory-edit"))
}
#[cfg(feature = "desktop-tauri")]
fn memory_edit_check()->bool{
    if packaged_memory_edit_check(){return true;}
    super::bubble_edge::host::check()&&super::bubble_edge::host::on_named_non_input_scratch_desktop()
        && std::env::args().any(|a|a=="--with-memory-edit")
        && !std::env::args().any(|a|a=="--with-home-entry"||a=="--with-bubble-lean"||a=="--with-short-recording"||a=="--verify-desktop"||a.starts_with("--verify-chat")||a=="--verify-toy-play"||a=="--verify-live"||a=="--with-resource-check")
        && !live_check()&&!voice_check()&&!image_check()&&!readback_check()
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_resource_probe(app:tauri::AppHandle,window:Window,state:State<'_,DesktopHostState>,action:String)->Result<serde_json::Value,String>{
    if window.label()!="main"||!state.preview_air_ball||!packaged_resource_check(){return Err("仅隔离桌面资源验收。".into());}
    let w=app.get_webview_window("main").ok_or("缺少主窗。")?;
    if idle_lifecycle_trial()&&matches!(action.as_str(),"bubble-state"|"bubble-escape"|"bubble-x"){
        use tauri::Emitter;
        let bubble=app.get_webview_window("bubble");
        if action!="bubble-state" {
            if bubble.as_ref().is_none_or(|b|!b.is_visible().unwrap_or(false)){return Err("隔离对话窗不可见。".into());}
            app.emit_to("bubble","aqua:idle-fixture-close",action.as_str()).map_err(|e|e.to_string())?;
            // The bubble may destroy itself before the emit returns. Dispatch is
            // not a visibility or destruction receipt; never query that handle again.
            return Ok(serde_json::json!({"dispatched":true,"action":action}));
        }
        let binding=super::bubble_edge::host::idle_absence(&state);
        let (visible,minimized)=match bubble.as_ref(){
            Some(b)=>match (b.is_visible(),b.is_minimized()){
                (Ok(v),Ok(m))=>(v,m),
                _=>return Ok(serde_json::json!({"known":false,"busy":true})),
            },
            None=>(false,false),
        };
        let destroyed=matches!(binding,Some((true,true)));
        let known=bubble.is_some()||matches!(binding,Some((true,_)));
        return Ok(serde_json::json!({"known":known,"exists":bubble.is_some(),"visible":visible,"minimized":minimized,"destroyed":destroyed,"busy":super::bubble::idle_interaction(&app)}));
    }
    match action.as_str(){
        "show"=>super::tray::show(&app,&w)?,"hide"=>super::tray::hide(&app,&w)?,
        "begin-a"|"end-a"|"begin-b"|"end-b"|"begin-a2"|"end-a2"=>{
            let expected=action!="begin-b"&&action!="end-b";
            if w.is_visible().map_err(|e|e.to_string())?!=expected{return Err("实际窗口可见性不匹配。".into());}
            println!("AQUA_RESOURCE_MARKER {action}");
        },_=>return Err("无效验收阶段。".into())
    }
    Ok(serde_json::json!({"visible":w.is_visible().map_err(|e|e.to_string())?,"minimized":w.is_minimized().map_err(|e|e.to_string())?}))
}

#[cfg(feature = "desktop-tauri")]
fn air_ball_available(state:&DesktopHostState)->bool{state.preview_air_ball || air_ball_check()}
#[cfg(feature = "desktop-tauri")]
fn gesture_support_check()->bool{toy_check() && std::env::args().any(|a|a=="--with-gesture-check") && std::env::args().any(|a|a=="--with-established-gesture-support") && super::bubble_edge::host::private_test_desktop() && packaged_models().is_none()}

// Only the release test runner owns this single-use profile. Nothing from a normal
// preview, the daily install, the model, or user-selected destinations can be saved here.
#[cfg(feature = "desktop-tauri")]
fn packaged_review_profile()->Option<PathBuf>{
    if !(packaged_air_ball_check() || packaged_body_check()){return None;}
    scratch_review_profile()
}
#[cfg(feature = "desktop-tauri")]
fn scratch_review_profile()->Option<PathBuf>{
    let root=local_dir().join("reviews/runtime").canonicalize().ok()?;
    let profile=PathBuf::from(std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")?).canonicalize().ok()?;
    (profile.parent()==Some(root.as_path()) && profile.file_name()?.to_str()?.starts_with("bubble-edge-check-")).then_some(profile)
}

#[cfg(feature = "desktop-tauri")]
fn natural_play_check()->bool{toy_check() && std::env::args().any(|a|a=="--with-autonomous-wake")}
#[cfg(feature = "desktop-tauri")]
fn natural_play_touch()->Option<&'static str>{
    if !natural_play_check(){return None;}
    std::env::args().find_map(|a|match a.as_str(){"--touch-at-arrival"=>Some("arrival"),"--touch-at-flight"=>Some("flight"),_=>None})
}

#[cfg(feature = "desktop-tauri")]
fn image_check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a| a == "--verify-chat-image-live")
}

#[cfg(feature = "desktop-tauri")]
pub(crate) fn readback_check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a|a=="--verify-chat-readback")
}

#[cfg(feature = "desktop-tauri")]
pub(crate) fn voice_check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a|a=="--verify-chat-voice-live" || a=="--verify-chat-transcription-live")
}

#[cfg(feature = "desktop-tauri")]
fn live_check() -> bool {
    std::env::args().any(|a| a == "--verify-jetson" || a == "--verify-roam")
}

#[cfg(feature = "desktop-tauri")]
fn roam_check() -> bool {
    std::env::args().any(|a| a == "--verify-roam")
}

#[cfg(feature = "desktop-tauri")]
fn local_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../.local")
}

// A packaged copy is self-contained. It must never borrow credentials or
// weights from a checkout when some of its local files are missing.
#[cfg(feature = "desktop-tauri")]
fn packaged_models() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.with_file_name("models");
    (dir.is_dir() || exe.file_name()?.eq_ignore_ascii_case("Aqua.exe")).then_some(dir)
}

fn desktop_model(form: &str, packaged: Option<PathBuf>, legacy: bool) -> Result<PathBuf, String> {
    let fallback = model_path(form)?;
    if let Some(dir) = packaged {
        return Ok(dir.join(format!("{form}.glb")));
    }
    if !legacy {
        for tag in [
            include_str!("../../model-milestone.txt").trim(),
            "r17_current",
        ] {
            let study = verification_asset(form, tag)?;
            if study.is_file() {
                return Ok(study);
            }
        }
    }
    Ok(fallback)
}

#[cfg(feature = "desktop-tauri")]
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args().any(|a| matches!(a.as_str(), "--verify-bubble-geometry" | "--verify-toy-play")) && !super::bubble_edge::host::private_test_desktop(){return Err("请使用隔离桌面测试入口。".into());}
    if std::env::args().any(|a| a == "--require-isolated-preview") {
        if app.config().identifier != PREVIEW_ID || !std::env::args().any(|a| a == "--verify-actions") || !super::bubble_edge::host::on_named_scratch_desktop() {
            return Err("Expected a private isolated preview package verification.".into());
        }
        // The default WebView2 user directory and the native store both resolve from this identifier.
        let data = app.path().app_local_data_dir()?;
        if data.file_name() != Some(std::ffi::OsStr::new(PREVIEW_ID)) {
            return Err("Preview data path resolves to a different application.".into());
        }
        println!("isolated preview identity and app-local data verified; packaged models only");
    }
    if std::env::args().any(|a|a=="--with-editor-routing") && !toy_check()
        && (app.config().identifier!=PREVIEW_ID || !packaged_editor_routing_check()) {
        return Err("Expected a private non-input preview editor verification.".into());
    }
    if std::env::args().any(|a|a=="--with-resource-check") && (app.config().identifier!=PREVIEW_ID || !packaged_resource_check()){return Err("Expected a private resource verification.".into());}
    if std::env::args().any(|a|a=="--with-texture-pixels")&&(app.config().identifier!=PREVIEW_ID||!packaged_texture_pixel_check()){return Err("Expected a private texture pixel verification.".into());}
    if std::env::args().any(|a|a=="--with-memory-edit"){
        let packaged=std::env::args().any(|a|a=="--require-isolated-preview"||a=="--verify-actions");
        if !memory_edit_check()||packaged&&(app.config().identifier!=PREVIEW_ID||!packaged_memory_edit_check()){
            return Err("Memory edit requires its own private debug or isolated preview desktop.".into());
        }
    }
    if std::env::args().any(|a|a=="--with-idle-lifecycle")&&(app.config().identifier!=PREVIEW_ID||!idle_lifecycle_trial()){return Err("Idle lifecycle requires the private 30Hz trial.".into());}
    if std::env::args().any(|a|a=="--with-idle-activity")&&(app.config().identifier!=PREVIEW_ID||!idle_activity_trial()){return Err("Idle activity requires its own private 30Hz trial.".into());}
    if std::env::args().any(|a|a=="--with-sampled-textures")&&(app.config().identifier!=PREVIEW_ID||!packaged_resource_check()||std::env::args().any(|a|a=="--with-idle-30hz")){return Err("Sampled textures require a separate isolated resource trial.".into());}
    let mut host = DesktopHostState::new_ephemeral();
    host.preview_air_ball = app.config().identifier == PREVIEW_ID && packaged_models().is_some();
    if std::env::args().any(|a| a=="--with-mature-desk-trial"){
        let mixed=std::env::args().any(|a| a=="--with-own-desk-chat" || a=="--with-own-desk-reload");
        if !host.preview_air_ball || !packaged_own_desk_check() || mixed {
            return Err("常规版单臂小桌诊断仅在单独的非输入试用桌面上开放。".into());
        }
        host.mature_desk_trial=true;
    }
    #[cfg(debug_assertions)]
    if super::window_edge_fixture::timing_choices(){host.chat=super::window_edge_fixture::timing_chat();}
    #[cfg(debug_assertions)]
    if super::window_edge_fixture::live_choices(){
        let alias=std::env::var("AQUA_OMNI_CHECK_SSH").map_err(|_|"请指定专用测试机 SSH 别名。")?;
        let backend=aqua_companion::jetson::window_check_backend(alias)?;
        host.chat=Chat::new(Some(backend),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    }
    #[cfg(debug_assertions)]
    if readback_check(){host.chat=super::readback::fixture();}
    #[cfg(debug_assertions)]
    if voice_check() {
        let alias=std::env::var("AQUA_OMNI_CHECK_SSH").map_err(|_|"请指定专用测试机 SSH 别名。")?;
        let backend=aqua_companion::jetson::voice_check_backend(alias).ok_or("无效的测试机别名。")?;
        host.chat=Chat::new(Some(backend),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    }
    #[cfg(debug_assertions)]
    if image_check() {
        let alias = std::env::var("AQUA_OMNI_CHECK_SSH").map_err(|_| "请指定专用测试机 SSH 别名。")?;
        let backend = aqua_companion::jetson::image_check_backend(alias).ok_or("无效的测试机别名。")?;
        host.chat = Chat::new(Some(backend), ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    }
    if !verifying() || live_check() {
        // Never silently switch to another device when an explicit override is invalid.
        let alias = std::env::current_exe()?.with_file_name("aqua-jetson.json");
        let backend = if app.config().identifier == PREVIEW_ID { None } else if alias.try_exists()? || packaged_models().is_some() {
            aqua_companion::jetson::configured_at(&alias)
        } else {
            aqua_companion::jetson::configured_at(&local_dir().join("jetson/aqua-jetson.json"))
        };
        if live_check() && backend.is_none() {
            return Err("缺少 Jetson 配置。".into());
        }
        let store = if verifying() {
            ChatStore::in_memory()
        } else {
            ChatStore::desktop(app.path().app_local_data_dir()?, None)
        };
        host.chat = Chat::new(backend, store, true, Arc::new(|_, _| {}));
    }
    if memory_edit_check(){host.chat=memory_budget_fixture();}
    if desk_chat_check(){
        if app.config().identifier!=PREVIEW_ID||!host.preview_air_ball{return Err("Expected private preview desk chat verification".into());}
        host.chat=desk_chat_fixture();
    }
    host.chat.enable_desktop_actions(1)?;
    if verifying() && !roam_check() {
        let hand_replay = (air_ball_check() || (host.preview_air_ball && packaged_air_ball_check()))
            && std::env::args().any(|a| a == "--with-own-hand-journey");
        if hand_replay {
            host.chat.verify_autonomy_daytime_with_random_epoch(1, Some(42))?;
        } else {
            host.chat.verify_autonomy_daytime(1)?;
        }
    }
    app.manage(host);
    let home_fixture=super::bubble_edge::host::check() && std::env::args().any(|a|a=="--with-home-entry") && super::bubble_edge::host::private_test_desktop();
    let home_path=app.path().app_local_data_dir().ok().map(|p|p.join("home-workbench.json"));
    app.manage(super::home::HomeService::new(home_path,verifying(),home_fixture)?);
    if std::env::args().any(|arg| arg == "--verify-desktop") {
        let window = app.get_webview_window("main").ok_or("缺少主窗口")?;
        crate::tray::install(app.handle(), &window)?;
        println!("hidden notification icon registered");
    }
    if (toy_check() && std::env::args().any(|a|a=="--with-editor-routing")
        && super::bubble_edge::host::private_test_desktop()) || super::bubble_edge::host::lean_check() || packaged_air_ball_check() || packaged_body_check() || packaged_editor_routing_check() {
        let window=app.get_webview_window("main").ok_or("缺少主窗口")?;
        window.set_position(tauri::PhysicalPosition::new(70,70))?;
        window.show()?;
    }
    if !verifying() {
        let window = app.get_webview_window("main").ok_or("缺少主窗口")?;
        if crate::tray::install(app.handle(), &window).is_err() {
            window.set_skip_taskbar(false)?;
        }
        window.show()?;
    }
    Ok(())
}

#[cfg(feature = "desktop-tauri")]
pub(crate) fn revoke_tray(state: &DesktopHostState) -> Result<(), String> {
    super::bubble_edge::host::revoke(state);
    state.chat.revoke_voice();
    let mut ctl = state.control.lock().map_err(|_| "无法更新桌面授权。")?;
    state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    ctl.generation += 1;
    ctl.visible = false;
    ctl.allowed = false;
    state.chat.cancel_autonomy(1)?;
    state.chat.desktop_poll(1, false, false)?;
    Ok(())
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn navigation_weights() -> Result<serde_json::Value, String> {
    let path = packaged_models()
        .unwrap_or_else(|| local_dir().join("models"))
        .join("navigation-policy.json");
    let bytes = std::fs::read(path).map_err(|_| "本机导航权重未生成。")?;
    serde_json::from_slice(&bytes).map_err(|_| "本机导航权重损坏。".into())
}

// A local development run can exercise candidate GLBs before art sign-off.
// Only a debug verification process can choose a milestone, never the WebView.
fn verification_asset(form: &str, milestone: &str) -> Result<PathBuf, String> {
    model_path(form)?;
    if milestone.is_empty()
        || milestone.len() > 64
        || !milestone
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("无效的建模里程碑。".into());
    }
    Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../.local/models")
        .join(format!("{form}_milestones"))
        .join(milestone)
        .join(format!("aqua_{form}_{milestone}.glb")))
}

// The repaired preview certificate is for one admitted local Q file only.
// The private Python launcher selects the matching worker; the normal WebView
// digest check still validates the actual bytes returned below.
#[cfg(feature = "desktop-tauri")]
fn surface_preview_requested()->bool{std::env::args().any(|a|a=="--surface-preview-model")}
#[cfg(feature = "desktop-tauri")]
fn preview_surface_asset(form:&str)->Result<PathBuf,String>{
    let args:Vec<String>=std::env::args().collect();
    let required=["--verify-toy-play","--with-ledge-support","--with-single-view-cadence","--with-rendered-surface-trace","--with-forearm-surface-pipe","--with-forearm-flow","--surface-preview-model"];
    let sha="6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4";
    if !cfg!(debug_assertions)||form!="chibi"||packaged_models().is_some()||!super::surface_fixture::ready()||
        !required.iter().all(|flag|args.iter().any(|a|a==flag))||args.iter().any(|arg|arg.starts_with("--verify-model=")||matches!(arg.as_str(),"--legacy-model"|"--with-leaf-hold"|"--with-air-ball"|"--with-gesture-check"|"--require-isolated-preview"))||
        std::env::var("AQUA_VERIFY_SURFACE_SOURCE_SHA").ok().as_deref()!=Some(sha){
        return Err("修复版形态仅用于指定的隔离窗沿证书验收。".into());
    }
    let root=local_dir().canonicalize().map_err(|_|"缺少本地验收目录。")?;
    let expected=root.join("reviews/chibi-expression-basis/chibi-r18.glb");
    let file=expected.canonicalize().map_err(|_|"缺少指定的修复版模型。")?;
    if file!=expected{return Err("验收模型不能指向其他路径。".into());}
    Ok(file)
}


#[cfg(feature = "desktop-tauri")]
use aqua_companion::desk_lease::DeskProfile;
#[cfg(feature = "desktop-tauri")]
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum DeskForm{Q,Mature}
#[cfg(feature = "desktop-tauri")]
impl DeskForm{fn parse(s:&str)->Option<Self>{match s{"chibi"=>Some(Self::Q),"mature"=>Some(Self::Mature),_=>None}}}
#[cfg(feature = "desktop-tauri")]
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum LoadPhase{Reserved,Reading,Ready(Option<DeskProfile>),Committed(Option<DeskProfile>)}
#[cfg(feature = "desktop-tauri")]
#[derive(Default)]
pub(super) struct DeskLoad{current:Option<(u64,DeskForm,LoadPhase)>}
#[cfg(feature = "desktop-tauri")]
impl DeskLoad{
    fn begin(&mut self,f:DeskForm)->Option<u64>{
        let g=self.current.map_or(0,|(old,_,_)|old).checked_add(1)?;
        self.current=Some((g,f,LoadPhase::Reserved));Some(g)
    }
    fn claim_read(&mut self,g:u64,f:DeskForm)->bool{
        if self.current!=Some((g,f,LoadPhase::Reserved)){return false;}
        self.current=Some((g,f,LoadPhase::Reading));true
    }
    fn read(&mut self,g:u64,f:DeskForm,profile:Option<DeskProfile>)->bool{
        if self.current!=Some((g,f,LoadPhase::Reading)){return false;}
        self.current=Some((g,f,LoadPhase::Ready(profile)));true
    }
    fn commit(&mut self,g:u64,f:DeskForm)->bool{
        if let Some((epoch,form,LoadPhase::Ready(profile)))=self.current{
            if epoch==g&&form==f{self.current=Some((g,f,LoadPhase::Committed(profile)));return true;}
        }false
    }
    fn committed(&self,g:u64)->Option<Option<DeskProfile>>{
        match self.current{Some((epoch,_,LoadPhase::Committed(p))) if epoch==g=>Some(p),_=>None}
    }
}
#[cfg(feature = "desktop-tauri")]
// Each controller belongs to its measured rig. The single-arm study also requires native isolation.
fn profile_for_digest(form:DeskForm,sha:&str,isolated_mature_trial:bool)->Option<DeskProfile>{
    match (form,sha) {
        (DeskForm::Q,"6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4")=>Some(DeskProfile::QRepairedDualArm),
        (DeskForm::Mature,"95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe") if isolated_mature_trial=>Some(DeskProfile::MatureSingleArm),
        _=>None,
    }
}
#[cfg(feature = "desktop-tauri")]
fn actual_desk_profile(form:DeskForm,bytes:&[u8],isolated_mature_trial:bool)->Option<DeskProfile>{
    use sha2::{Sha256,Digest};
    if form==DeskForm::Mature && !isolated_mature_trial{return None;}
    let sha=Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect::<String>();
    profile_for_digest(form,&sha,isolated_mature_trial)
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn actual_desk_load_generation_and_digest_gate(){
    use DeskForm::*;use DeskProfile::*;
    const QH:&str="6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4";
    const MH:&str="95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe";
    for trial in [false,true]{
        assert_eq!(profile_for_digest(Q,QH,trial),Some(QRepairedDualArm));
        assert_eq!(profile_for_digest(Q,MH,trial),None);assert_eq!(profile_for_digest(Mature,QH,trial),None);
        assert_eq!(actual_desk_profile(Q,b"unmatched glb",trial),None);assert_eq!(actual_desk_profile(Mature,b"unmatched glb",trial),None);
    }
    assert_eq!(profile_for_digest(Mature,MH,false),None);
    assert_eq!(profile_for_digest(Mature,MH,true),Some(MatureSingleArm));
    let mut s=DeskLoad::default();assert_eq!(s.begin(Q),Some(1));assert!(!s.read(1,Q,Some(QRepairedDualArm)));
    assert!(s.claim_read(1,Q));assert!(!s.claim_read(1,Q));assert!(s.read(1,Q,Some(QRepairedDualArm)));assert!(s.commit(1,Q));assert!(!s.commit(1,Q));
    // A recreated WebView (no previous JS epoch) gets a fresh native serial.
    assert_eq!(s.committed(1),Some(Some(QRepairedDualArm)));assert_eq!(s.begin(Q),Some(2));assert_eq!(s.committed(1),None);assert!(!s.claim_read(1,Q));assert!(!s.claim_read(2,Mature));assert!(s.claim_read(2,Q));assert!(!s.commit(1,Q));
    assert_eq!(s.begin(Mature),Some(3));assert!(!s.read(2,Q,Some(QRepairedDualArm)));assert!(!s.claim_read(2,Q));assert!(!s.commit(3,Mature));
    assert!(s.claim_read(3,Mature));assert!(s.read(3,Mature,None));assert!(!s.commit(3,Q));assert!(s.commit(3,Mature));assert_eq!(s.committed(3),Some(None));
    assert_eq!(s.begin(Mature),Some(4));assert!(s.claim_read(4,Mature));assert!(s.read(4,Mature,Some(MatureSingleArm)));assert!(s.commit(4,Mature));assert_eq!(s.committed(4),Some(Some(MatureSingleArm)));
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_begin_load(window:Window,state:State<'_,DesktopHostState>,form:String)->Result<u64,String>{
    if !state.preview_air_ball||window.label()!="main"{return Err("当前窗口没有试用形态装载权限。".into());}
    let f=DeskForm::parse(&form).ok_or("不支持此形态。")?;
    let mut gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
    let g=gate.begin(f).ok_or("形态代际已耗尽。")?;
    state.chat.desktop_desk_invalidate_load(1)?;Ok(g)
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_asset(window:Window,state:State<'_,DesktopHostState>,form: String,model_epoch:Option<u64>) -> Result<tauri::ipc::Response, String> {
    // Native mint precedes IO; claim the outstanding request exactly once.
    let load=if state.preview_air_ball{
        if window.label()!="main"{return Err("当前窗口没有装载形态权限。".into());}
        let g=model_epoch.ok_or("缺少形态装载代际。")?;let f=DeskForm::parse(&form).ok_or("不支持此形态。")?;
        let mut gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
        if !gate.claim_read(g,f){return Err("旧形态或重复装载请求。".into());}Some((g,f))
    }else{None};
    let study =
        std::env::args().find_map(|arg| arg.strip_prefix("--verify-model=").map(str::to_owned));
    let path = match study {
        _ if surface_preview_requested()=>preview_surface_asset(&form)?,
        _ if leaf_hold_check()||air_ball_check()||gesture_support_check() => {
            model_path(&form)?; // reject every form except the two supported names
            let root=local_dir().join("reviews/volume-graft").canonicalize().map_err(|_|"缺少有机尾叶验收目录。")?;
            let expected=root.join(&form).join("organic-y").join("Aqua.glb");
            let file=expected.canonicalize().map_err(|_|"缺少有机尾叶验收模型。")?;
            if file!=expected{return Err("验收模型不能指向其他路径。".into());}
            file
        },
        Some(name) if cfg!(debug_assertions) && verifying() => verification_asset(&form, &name)?,
        _ => desktop_model(
            &form,
            packaged_models(),
            std::env::args().any(|a| a == "--legacy-model"),
        )?,
    };
    let bytes=std::fs::read(path).map_err(|_|"本地模型不可用。")?;
    if let Some((g,f))=load{
        let profile=actual_desk_profile(f,&bytes,state.mature_desk_trial);
        let mut gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
        if !gate.read(g,f,profile){return Err("旧形态装载结果。".into());}
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_form(
    app:tauri::AppHandle,
    window:Window,
    state: State<'_, DesktopHostState>,
    form: String,
    model_epoch:Option<u64>,
) -> Result<aqua_companion::life::LifeSnapshot, String> {
    model_path(&form)?;
    // Hold the same host lock through set_form: no newer byte request can interleave with this commit.
    let _load=if state.preview_air_ball{
        if window.label()!="main"{return Err("当前窗口没有装载形态权限。".into());}
        let mut gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
        if !gate.commit(model_epoch.ok_or("缺少形态代际。")?,DeskForm::parse(&form).ok_or("不支持此形态。")?){return Err("旧形态或未完成的装载。".into());}Some(gate)
    }else{None};
    super::bubble_edge::host::revoke(&state);
    super::readback::revoke(&app,&state);
    state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    state.chat.set_form(1, &form);
    let _=app.emit_to("bubble","aqua:voice-stop",());
    state
        .chat
        .world_context(1)
        .map(|(world, _)| world.life)
        .ok_or_else(|| "形态切换未确认。".into())
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn window_location(
    window: Window,
    state: State<'_, DesktopHostState>,
    target: Option<[f64; 2]>,
    stroll: Option<u64>,
) -> Result<[f64; 2], String> {
    // Reject stale model writes even if the WebView has a frame in flight.
    let guard = state.control.lock().map_err(|_| "无法读取桌面授权。")?;
    if target.is_some()
        && stroll
            .is_some_and(|revision| !guard.enabled() || !state.chat.stride_allowed(1, revision))
    {
        return Err("自主移动已结束。".into());
    }
    position(&window, target)
}

#[cfg(feature = "desktop-tauri")]
fn play_workspace(window: &Window) -> Result<(crate::workspace::WorkArea, [u32;2], [i32;2]), String> {
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("显示器不可用")?;
    use crate::workspace::{navigation_workspace, WorkArea};
    let area_of = |monitor: &tauri::Monitor| {
        let area = monitor.work_area();
        WorkArea {
            origin: [area.position.x, area.position.y],
            size: [area.size.width, area.size.height],
        }
    };
    let current = area_of(&monitor);
    let areas: Vec<_> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(area_of)
        .collect();
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let workspace =
        navigation_workspace(&areas, current, [pos.x, pos.y], [size.width, size.height])?;
    Ok((workspace,[size.width,size.height],[pos.x,pos.y]))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn toy_scale(window:Window)->Result<[f64;2],String>{
    if window.label()!="main" { return Err("仅主窗口能显示玩具。".into()); }
    let (work,size,_)=play_workspace(&window)?;
    toy_view(work.size,size)
}

#[cfg(feature = "desktop-tauri")]
fn toy_view(work:[u32;2], size:[u32;2])->Result<[f64;2],String>{
    if size.contains(&0){return Err("桌面暂不可用。".into());}
    Ok([0,1].map(|i|f64::from(work[i].saturating_sub(size[i]))/f64::from(size[i])))
}

#[cfg(feature = "desktop-tauri")]
fn body_and_toy_view(window:&Window)->Result<([f64;2],f64),String>{
    let (workspace,size,pos)=play_workspace(window)?;
    let (_,point)=placement(workspace.origin,workspace.size,size,pos,None)?;
    Ok((point,toy_view(workspace.size,size)?[0]))
}

#[cfg(feature = "desktop-tauri")]
fn position(window: &Window, target: Option<[f64; 2]>) -> Result<[f64; 2], String> {
    let (workspace,size,pos)=play_workspace(window)?;
    let measure = |point, request| {
        placement(
            workspace.origin,
            workspace.size,
            size,
            point,
            request,
        )
    };
    let (xy, location) = measure(pos, target)?;
    if target.is_none() || xy == pos {
        return Ok(location);
    }
    window
        .set_position(tauri::PhysicalPosition::new(xy[0], xy[1]))
        .map_err(|e| e.to_string())?;
    let actual = window.outer_position().map_err(|e| e.to_string())?;
    Ok(measure([actual.x, actual.y], None)?.1)
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_status(app:tauri::AppHandle,state: State<'_, DesktopHostState>) -> Result<serde_json::Value, String> {
    let mut result=serde_json::json!({
        "verifying": verifying(), "doubleClickMs": unsafe{windows_sys::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime()}, "gestureCheck":toy_check() && std::env::args().any(|a|a=="--with-gesture-check") || state.preview_air_ball && packaged_body_check(), "packagedBodyCheck": state.preview_air_ball && packaged_body_check(), "stomachDropCheck":toy_check() && std::env::args().any(|a|a=="--with-stomach-drop"), "bubbleGeometryCheck":super::bubble_edge::host::check(), "bubbleEdge":super::bubble_edge::host::status(&state)?, "edgeCheck":super::window_edge_fixture::enabled(), "edgeChoices":super::window_edge_fixture::choices(), "edgeModel":super::window_edge_fixture::live_choices(), "edgeTiming":super::window_edge_fixture::timing_choices(), "edgeContactPair":super::window_edge_fixture::paired_contact(), "liveCheck": live_check(), "imageCheck": image_check(), "readbackCheck": readback_check(), "readbackAllowed": readback_allowed(&state), "readbackActive": readback_check() && state.readback.active(), "voiceCheck": voice_check(), "transcriptionCheck": voice_check() && std::env::args().any(|a|a=="--verify-chat-transcription-live"), "roam": roam_check(),
        "gestureSupportRig":gesture_support_check(),"leafHoldCheck":leaf_hold_check(),"ownDeskCandidate":state.preview_air_ball,"airBallAvailable":air_ball_available(&state),"airBallCheck":air_ball_check() || (state.preview_air_ball && packaged_air_ball_check()),"ownAirJourneyCheck":(air_ball_check() || (state.preview_air_ball && packaged_air_ball_check())) && std::env::args().any(|a|a=="--with-own-hand-journey"),"airBallLocalSheet":air_ball_check() || (state.preview_air_ball && packaged_review_profile().is_some()), "toyCheck": toy_check(), "editorRoutingCheck":toy_check() && std::env::args().any(|a|a=="--with-editor-routing") || state.preview_air_ball && packaged_editor_routing_check(), "ledgeSupportCheck":toy_check() && super::ledge_fixture::enabled(), "contactSurfaceCheck": toy_check() && std::env::args().any(|a|a=="--with-contact-surface"), "selfPlayCheck":natural_play_check(), "interruptPlayCheck":natural_play_touch(), "poseCheck": std::env::args().any(|a| a == "--verify-poses"),
        "actionCheck": std::env::args().any(|a| a == "--verify-actions"),
        "ledgeTraceCheck":toy_check() && super::ledge_fixture::enabled() && std::env::args().any(|v|v=="--with-rendered-surface-trace"),
        "ledgeCadenceCheck":toy_check() && super::ledge_fixture::enabled() && std::env::args().any(|v|v=="--with-single-view-cadence"),
        "recordingCheck":super::bubble_edge::host::check() && std::env::args().any(|a|a=="--with-short-recording") && super::bubble_edge::host::on_named_non_input_scratch_desktop(),
        "observeMotion": std::env::args().any(|a| a == "--observe-motion"),
        "arrivalTolerance": aqua_companion::autonomy::MOTION_ARRIVAL_TOLERANCE,
        "chat": state.chat.action(1, "state", "")?,
    });
    result["ownDeskCheck"]=(state.preview_air_ball&&packaged_own_desk_check()).into();
    result["resourceCheck"]=(state.preview_air_ball&&packaged_resource_check()).into();
    result["resourceIdle30"]=(state.preview_air_ball&&packaged_resource_check()&&std::env::args().any(|a|a=="--with-idle-30hz")).into();
    let memory_check=memory_edit_check()&&(!packaged_memory_edit_check()||state.preview_air_ball);
    result["memoryEditCheck"]=memory_check.into();
    if memory_check{
        let bubble=app.get_webview_window("bubble");
        let binding=super::bubble_edge::host::idle_absence(&state);
        let visible=bubble.as_ref().and_then(|w|w.is_visible().ok());
        result["memoryEditBubble"]=serde_json::json!({"exists":bubble.is_some(),"visible":visible,"destroyed":matches!(binding,Some((true,true)))});
    }
    result["idleLifecycleCheck"]=(state.preview_air_ball&&idle_lifecycle_trial()).into();
    result["idleActivityCheck"]=(state.preview_air_ball&&idle_activity_trial()).into();
    result["resourceSampledTextures"]=(state.preview_air_ball&&packaged_resource_check()&&std::env::args().any(|a|a=="--with-sampled-textures")&&!std::env::args().any(|a|a=="--with-idle-30hz")).into();
    result["texturePixelsCheck"]=(state.preview_air_ball&&packaged_texture_pixel_check()).into();
    let desk_reload = state.preview_air_ball && packaged_own_desk_check() && std::env::args().any(|a|a=="--with-own-desk-reload");
    result["deskReloadCheck"]=desk_reload.into();
    if state.mature_desk_trial{
        result["matureDeskTrial"]=true.into();
        result["matureDeskTicket"]=serde_json::to_value(state.chat.desktop_desk_view(1)?).map_err(|_|"无法读取常规版诊断桌状态。")?;
    }
    if desk_reload { result["deskReloadTicket"]=serde_json::to_value(state.chat.desktop_desk_view(1)?).map_err(|_|"无法读取当前小桌状态。")?; }
    if state.preview_air_ball&&desk_chat_check(){
        use std::sync::atomic::Ordering;
        result["deskChatCheck"]=true.into();
        result["deskChatTicket"]=serde_json::to_value(state.chat.desktop_desk_view(1)?).map_err(|_|"Cannot read private desk ticket")?;
        result["deskChatEntered"]=DESK_CHAT_ENTER.load(Ordering::Acquire).into();
        result["deskChatReturned"]=DESK_CHAT_RETURN.load(Ordering::Acquire).into();
    }
    if super::surface_fixture::ready() {
        result["ledgePipeCheck"]=true.into();
        result["ledgeFlowCheck"]=std::env::args().any(|v|v=="--with-forearm-flow").into();
        result["bubbleLeanFlowCheck"]=(super::bubble_edge::host::lean_check() && surface_preview_requested() && std::env::args().any(|v|v=="--with-conversation-forearm-flow")).into();
        result["bubbleEgressCheck"]=(super::bubble_edge::host::lean_check() && surface_preview_requested() && std::env::args().any(|v|v=="--with-conversation-forearm-egress")).into();
        result["ledgePipeSource"]=std::env::var("AQUA_VERIFY_SURFACE_SOURCE_SHA").ok().into();
        result["ledgePipeModel"]=(if surface_preview_requested(){"preview-989c260"}else{"original-r18-flow"}).into();
    }
    Ok(result)
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub async fn desktop_life(
    app: tauri::AppHandle,
    window: Window,
    generation: u64,
    pointer: Option<PointerCue>,
    private_pointer_quiet: Option<bool>,
) -> Result<serde_json::Value, String> {
    if window.label()!="main" {return Err("只有角色窗口能接收自主生活反馈。".into());}
    // Read physical coordinates on the window thread before entering the model worker.
    // Capture before dispatch. A worker that lost its grant must never start a device request.
    let epoch = app
        .state::<DesktopHostState>()
        .decision_epoch
        .load(Ordering::Acquire);
    let (point,span_x) = body_and_toy_view(&window)?;
    let idle_interaction=super::bubble::idle_interaction(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<DesktopHostState>();
        let mode = *state.control.lock().map_err(|_| "无法读取桌面授权。")?;
        if mode.generation != generation {
            return Err("已撤回桌面授权。".to_owned());
        }
        if verifying()
            && !roam_check() && !toy_check() && !packaged_air_ball_check()
            && mode.enabled()
            && state
                .chat
                .world_context(1)
                .is_some_and(|(world, _)| world.life.motion.is_none())
        {
            // Only in the isolated check. Advance decision opportunities, never the outcome.
            state.chat.verify_autonomy_due(1)?;
        }
        let mut observation = mode.observation(point);
        if mode.enabled() && mode.jetson {
            observation.pointer = pointer;
        }
        // Revoke stale grant before allowing the ordinary scheduler to continue.
        if air_ball_available(&state){let _=state.chat.air_ball(1,observation,epoch,aqua_companion::air_ball::AirBallRequest::Inspect)?;}
        // A private toy preference may use the existing visible-surface hit-test. It never
        // enters the model observation. Missing or stale pointer information declines it.
        let own_observation=air_ball_available(&state).then(|| {
            let mut c=observation;
            if private_pointer_quiet!=Some(true){ c.pointer=Some(PointerCue::Passing); }
            c
        });
        let life = state.chat.autonomy_in_view_with_affordance_if(
            1, observation, mode.enabled() && mode.jetson, Some(span_x), own_observation,
            || state.decision_epoch.load(Ordering::Acquire) == epoch,
        )?;
        let current = *state.control.lock().map_err(|_| "无法读取桌面授权。")?;
        if current.generation != generation {
            return Err("桌面状态已变化。".to_owned());
        }
        let mut latest=current.observation(point);
        latest.pointer=observation.pointer;
        let air=if air_ball_available(&state){state.chat.air_ball(1,latest,state.decision_epoch.load(Ordering::Acquire),aqua_companion::air_ball::AirBallRequest::Inspect)?}else{None};
        let play_bubble=air.is_none()&&state.chat.take_play_bubble_if(1,life.revision,latest,||state.decision_epoch.load(Ordering::Acquire)==epoch)?;
        let own_air_ball=if air_ball_available(&state)&&air.is_none()&&!play_bubble {
            let mut quiet_view=latest;
            if private_pointer_quiet != Some(true) { quiet_view.pointer=Some(PointerCue::Passing); }
            state.chat.take_own_air_ball_if(1,life.revision,quiet_view,epoch,||state.decision_epoch.load(Ordering::Acquire)==epoch)?
        }else{None};
        if std::env::args().any(|arg| arg == "--observe-motion") {
            println!("motion {:?} {:?} {:?} {:?}", observation.pointer,
                life.last_decision.map(|r| (r.source, r.action)), life.step, life.tail);
        }
        let mut result=serde_json::json!({
            "life": life, "catalog": state.chat.reading_catalog(1),
            "blocked": current.blocked, "play_bubble": play_bubble, "air_ball":air_ball_json(air), "own_air_ball":own_air_ball,
            "mood": state.chat.world_context(1).map(|(world, _)| world.mood)
        });
        if let Some(busy)=idle_interaction {result["idleInteraction"]=busy.into();}
        Ok(result)
    })
    .await
    .map_err(|_| "自主决策服务不可用。")?
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_control(
    app:tauri::AppHandle,
    state: State<'_, DesktopHostState>,
    visible: bool,
    allowed: bool,
    jetson: bool,
    lively: bool,
) -> Result<u64, String> {
    let mut ctl = state.control.lock().map_err(|_| "无法更新桌面授权。")?;
    state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    ctl.generation += 1;
    let revoked = (ctl.generation > 1 && ctl.jetson != jetson) || !visible || !allowed;
    ctl.visible = visible;
    ctl.allowed = allowed;
    ctl.jetson = jetson;
    if ctl.lively != Some(lively) {
        state
            .chat
            .set_autonomy(1, if lively { "lively" } else { "quiet" });
        ctl.lively = Some(lively);
    }
    if revoked {
        state.chat.cancel_autonomy(1)?;
    }
    if !visible {
        state.chat.desktop_poll(1, false, false)?;
    }
    let generation=ctl.generation;
    drop(ctl);
    if !visible {super::bubble_edge::host::revoke(&state);super::readback::revoke(&app,&state);super::window_edge_fixture::revoke(&app);}
    Ok(generation)
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn motion_receipt(
    window: Window,
    state: State<'_, DesktopHostState>,
    revision: u64,
    outcome: MotionOutcome,
) -> Result<aqua_companion::life::LifeSnapshot, String> {
    if window.label()!="main" {return Err("只有角色窗口能确认移动结果。".into());}
    // Never accept a renderer-supplied coordinate as proof of arrival.
    state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    state
        .chat
        .motion_receipt(1, revision, position(&window, None)?, outcome)
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_read(
    state: State<'_, DesktopHostState>,
    action: aqua_companion::reading::ReadingAction,
    revision: u64,
) -> Result<aqua_companion::life::LifeSnapshot, String> {
    state.chat.reading_action(1, &action, revision)
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_toys(window:Window,state:State<'_,DesktopHostState>, revision:u64, action:aqua_companion::life::toys::ToyAction)->Result<aqua_companion::life::LifeSnapshot,String>{
    if window.label()!="main"{return Err("只有角色窗口能操作玩具。".into());}
    let mode=state.control.lock().map_err(|_|"无法读取桌面授权。")?;
    let (point,span_x)=body_and_toy_view(&window)?;
    let updated=state.chat.desktop_toys(1,revision,action,mode.observation(point),span_x)?;
    state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    Ok(updated)
}

#[cfg(feature = "desktop-tauri")]
#[derive(serde::Deserialize)]
#[serde(tag="kind",rename_all="snake_case",deny_unknown_fields)]
pub enum AirBallAction {
    Offer{life:u64,center:[f64;3],radius:f64},
    SelfOffer{life:u64,ticket:u64,center:[f64;3],radius:f64,pointer_quiet:bool},
    Contact{lease:u64,revision:u64,point:[f64;3],previous:[f64;3],mesh:u32,primitive:u32,triangle:u32,clearance:f64},
    Nudge{lease:u64,revision:u64},
    Cancel{lease:u64},
}
#[cfg(feature = "desktop-tauri")]
fn air_ball_json(value:Option<aqua_companion::air_ball::AirBall>)->serde_json::Value{
    value.map(|b|serde_json::json!({"lease":b.lease,"revision":b.revision,"center":b.center,"radius":b.radius,"spent":b.spent,"from":b.from})).unwrap_or(serde_json::Value::Null)
}
#[cfg(feature = "desktop-tauri")]
// First-party renderer profile must agree with the already committed native load; the old repaired_q flag can only nominate Q.
fn admitted_desk_profile(actual:Option<DeskProfile>,legacy:Option<bool>,profile:Option<DeskProfile>)->Option<DeskProfile>{
    use DeskProfile::*;
    match (actual,legacy,profile){
        (Some(QRepairedDualArm),Some(true),None|Some(QRepairedDualArm))|(Some(QRepairedDualArm),None,Some(QRepairedDualArm))=>Some(QRepairedDualArm),
        (Some(MatureSingleArm),None|Some(false),Some(MatureSingleArm))=>Some(MatureSingleArm),
        _=>None
    }
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn desktop_desk_registration_legacy_and_profile_gate(){
    use DeskProfile::*;
    assert_eq!(admitted_desk_profile(Some(QRepairedDualArm),Some(true),None),Some(QRepairedDualArm));
    assert_eq!(admitted_desk_profile(Some(MatureSingleArm),None,Some(MatureSingleArm)),Some(MatureSingleArm));
    assert_eq!(admitted_desk_profile(Some(MatureSingleArm),Some(false),Some(MatureSingleArm)),Some(MatureSingleArm));
    assert_eq!(admitted_desk_profile(Some(MatureSingleArm),None,None),None);
    assert_eq!(admitted_desk_profile(None,Some(false),Some(MatureSingleArm)),None);
    assert_eq!(admitted_desk_profile(None,Some(true),None),None);
    assert_eq!(admitted_desk_profile(Some(QRepairedDualArm),None,Some(MatureSingleArm)),None);
    assert_eq!(admitted_desk_profile(Some(MatureSingleArm),Some(true),Some(MatureSingleArm)),None);
}

#[cfg(feature = "desktop-tauri")]
#[derive(serde::Deserialize)]
#[serde(tag="op",rename_all="snake_case",deny_unknown_fields)]
pub enum DeskRequest{
    Register{epoch:u64,model_epoch:u64,repaired_q:Option<bool>,profile:Option<aqua_companion::desk_lease::DeskProfile>,visible:bool,grounded_idle:bool,conflict:bool,enabled:bool},
    Offer,Cancel{ticket:u64},Claim{ticket:u64},
    Receipt{ticket:u64,frame:u64,draw:aqua_companion::desk_lease::DrawState},SceneGone{ticket:u64},
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_desk(window:Window,state:State<'_,DesktopHostState>,req:DeskRequest)->Result<serde_json::Value,String>{
    use aqua_companion::desk_lease::{DrawState,Registration};
    if window.label()!="main"||!state.preview_air_ball{return Err("当前窗口没有小桌能力。".into());}
    let visible=window.is_visible().unwrap_or(false)&&!window.is_minimized().unwrap_or(true)&&edge_allowed(&state);
    // The renderer reports its rig/pose; native verifies the load and window, then the domain verifies revision and ticket.
    Ok(match req{
        DeskRequest::Register{epoch,model_epoch,repaired_q,profile,visible:shown,grounded_idle,conflict,enabled}=>{
            let gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
            let actual=gate.committed(model_epoch).ok_or("旧形态或未完成的装载。")?;
            serde_json::to_value(state.chat.desktop_desk_register(1,Registration{epoch,model_epoch,profile:admitted_desk_profile(actual,repaired_q,profile),visible:shown&&visible,grounded_idle,conflict:conflict||!visible,enabled})?).map_err(|e|e.to_string())?
        },
        DeskRequest::Offer=>{if !visible{return Err("当前桌宠不可用。".into());}serde_json::to_value(state.chat.desktop_desk_offer(1)?).map_err(|e|e.to_string())?},
        DeskRequest::Cancel{ticket}=>serde_json::json!(state.chat.desktop_desk_cancel_ticket(1,ticket)?),
        DeskRequest::Claim{ticket}=>serde_json::json!(visible&&state.chat.desktop_desk_claim(1,ticket)?),
        DeskRequest::Receipt{ticket,frame,draw}=>serde_json::json!((visible||matches!(draw,DrawState::Retired|DrawState::Failed))&&state.chat.desktop_desk_receipt(1,ticket,frame,draw)?),
        DeskRequest::SceneGone{ticket}=>serde_json::json!(state.chat.desktop_desk_scene_gone(1,ticket)?),
    })
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_air_ball(window:Window,state:State<'_,DesktopHostState>,action:AirBallAction)->Result<serde_json::Value,String>{
    use aqua_companion::air_ball::{AirBallRequest,Witness};
    if !air_ball_available(&state)||window.label()!="main" || !window.is_visible().unwrap_or(false){return Err("当前窗口不接受浮泡。".into());}
    let mode=state.control.lock().map_err(|_|"无法读取桌面授权。")?;
    let point=position(&window,None)?;
    let mut observation=mode.observation(point);
    let request=match action{
        AirBallAction::Offer{life,center,radius}=>AirBallRequest::Offer{life,center,radius},
        AirBallAction::SelfOffer{life,ticket,center,radius,pointer_quiet}=>{
            if !pointer_quiet {observation.pointer=Some(PointerCue::Passing);}
            AirBallRequest::SelfOffer{life,ticket,center,radius}
        },
        AirBallAction::Contact{lease,revision,point,previous,mesh,primitive,triangle,clearance}=>AirBallRequest::Contact(Witness{lease,revision,point,previous,mesh,primitive,triangle,clearance}),
        AirBallAction::Nudge{lease,revision}=>AirBallRequest::Nudge{lease,revision},
        AirBallAction::Cancel{lease}=>AirBallRequest::Cancel{lease},
    };
    let epoch=state.decision_epoch.load(Ordering::Acquire);
    let result=state.chat.air_ball(1,observation,epoch,request)?;
    Ok(air_ball_json(result))
}

#[cfg(feature = "desktop-tauri")]
pub fn apply_desktop_posture(window: &Window, state: &DesktopHostState, action: &str) -> Result<aqua_companion::life::LifeSnapshot, String> {
    if window.label() != "main" { return Err("仅主窗口能执行生活动作。".into()); }
    let control = state.control.lock().map_err(|_| "无法读取桌面授权。")?;
    let point = position(window, None)?;
    state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    state.chat.desktop_action(1, action, control.observation(point))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_close(app: tauri::AppHandle, state: State<'_, DesktopHostState>) {
    state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    let _ = state.chat.cancel_autonomy(1);
    app.exit(0);
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_pose_sheet(window: Window, png: Vec<u8>, kind: Option<String>) -> Result<(), String> {
    let edge_check=super::window_edge_fixture::enabled();
    let toys = toy_check() && super::bubble_edge::host::private_test_desktop();
    if window.label() != "main"
        || (!edge_check && !toys && !std::env::args().any(|a| matches!(a.as_str(), "--verify-poses" | "--verify-actions" | "--observe-motion")))
        || !png.starts_with(b"\x89PNG\r\n\x1a\n")
        || png.len() > 8_000_000
    {
        return Err("无效的姿态核验。".into());
    }
    if kind.as_deref()==Some("bubble_forearm"){
        let enabled=toys && super::bubble_edge::host::lean_check() && surface_preview_requested() && std::env::args().any(|a|a=="--with-conversation-forearm-flow");
        if !enabled{return Err("仅限自有气泡非输入桌面验收。".into());}
        let dir=local_dir().join("reviews/runtime/ledge-support/preview/conversation");
        std::fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
        return std::fs::write(dir.join("Aqua-bubble-forearm-witness.png"),png).map_err(|e|e.to_string());
    }
    if let Some(index)=kind.as_deref().and_then(|s|s.strip_prefix("own_desk_frame_")){
        if !packaged_own_desk_check()||index.len()!=3||!index.bytes().all(|c|c.is_ascii_digit())||index.parse::<usize>().ok().is_none_or(|i|i>=160){return Err("仅隔离桌面固定帧号核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join(format!("own-desk-frame-{index}.png")),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("own_desk_side"){
        if !packaged_own_desk_check(){return Err("仅隔离桌面试用核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("Aqua-own-desk-side.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("own_desk_sequence"){
        if !packaged_own_desk_check(){return Err("仅隔离桌面试用核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("Aqua-own-desk-sequence.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("own_desk"){
        if !packaged_own_desk_check(){return Err("仅隔离桌面试用核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("Aqua-own-desk-witness.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("air_ball") && packaged_air_ball_check(){
        let dir=packaged_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("air-ball-witness.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("body_attention"){
        let dir=if packaged_body_check(){
            packaged_review_profile().ok_or("专用采集目录无效。")?
        }else if toys && std::env::args().any(|a|a=="--with-gesture-check"){
            local_dir().join("reviews/runtime/body-directed-attention")
        }else{return Err("非独立轻触核验。".into());};
        std::fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
        return std::fs::write(dir.join("Aqua-reading-touch-response.png"),png).map_err(|e|e.to_string());
    }
    let contact_check=toys && std::env::args().any(|a|a=="--with-contact-surface");
    if let Some(k)=kind.as_deref(){if !(contact_check && k=="physical_bubble" || leaf_hold_check() && k=="leaf_hold" || air_ball_check() && k=="air_ball") {return Err("未知的预览图类型。".into());}}
    let dir = local_dir().join("reviews/runtime");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if toys {
        let name=if kind.as_deref()==Some("air_ball") {"air-ball.png"} else if kind.as_deref()==Some("leaf_hold") {"leaf-hold.png"} else if kind.as_deref()==Some("physical_bubble") {"fluke-bubble.png"} else if super::ledge_fixture::enabled() {"ledge-support.png"} else if contact_check {"skinned-touch.png"} else if let Some(stage)=natural_play_touch() {if stage=="arrival" {"toy-play-after-touch.png"} else {"toy-play-interrupted-bubble.png"}} else if natural_play_check() {"toy-play-after-nap.png"} else {"toy-play.png"};
        return std::fs::write(dir.join(name),png).map_err(|e|e.to_string());
    }
    if edge_check { return std::fs::write(dir.join("window-edge-reading.png"),png).map_err(|e|e.to_string()); }
    let name = format!(
        "poses-{}-{}.png",
        aqua_companion::life::now_unix_secs(),
        std::process::id()
    );
    std::fs::write(dir.join(name), png).map_err(|e| e.to_string())
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn verify_own_desk_menu(window:Window,state:State<'_,DesktopHostState>)->Result<[i32;2],String>{
    use windows_sys::Win32::{Graphics::Gdi::*,Storage::Xps::PrintWindow,UI::WindowsAndMessaging::{IsWindowVisible,IsIconic}};
    if window.label()!="main"||!state.preview_air_ball||!packaged_own_desk_check(){return Err("仅隔离桌面试用核验。".into());}
    let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
    let hwnd=window.hwnd().map_err(|e|e.to_string())?.0 as windows_sys::Win32::Foundation::HWND;
    let size=window.inner_size().map_err(|e|e.to_string())?;let (w,h)=(size.width as i32,size.height as i32);
    if !(40..=4096).contains(&w)||!(40..=4096).contains(&h){return Err("无效自有窗画幅。".into());}
    let pixels=unsafe{
        if IsWindowVisible(hwnd)==0||IsIconic(hwnd)!=0{return Err("自有窗不可见。".into());}
        let dc=GetDC(hwnd);if dc.is_null(){return Err("自有窗DC无效。".into());}
        let mem=CreateCompatibleDC(dc);if mem.is_null(){ReleaseDC(hwnd,dc);return Err("捕获DC无效。".into());}
        let bmp=CreateCompatibleBitmap(dc,w,h);if bmp.is_null(){DeleteDC(mem);ReleaseDC(hwnd,dc);return Err("捕获位图无效。".into());}
        let prev=SelectObject(mem,bmp);let ok=!prev.is_null()&&PrintWindow(hwnd,mem,3)!=0;SelectObject(mem,prev);
        let mut info:BITMAPINFO=std::mem::zeroed();info.bmiHeader.biSize=std::mem::size_of::<BITMAPINFOHEADER>() as u32;info.bmiHeader.biWidth=w;info.bmiHeader.biHeight=-h;info.bmiHeader.biPlanes=1;info.bmiHeader.biBitCount=32;info.bmiHeader.biCompression=BI_RGB;
        let mut bytes=vec![0u8;w as usize*h as usize*4];
        let n=if ok{GetDIBits(dc,bmp,0,h as u32,bytes.as_mut_ptr().cast(),&mut info,DIB_RGB_COLORS)}else{0};
        DeleteObject(bmp);DeleteDC(mem);ReleaseDC(hwnd,dc);
        if n!=h{return Err("自有WebView菜单未捕获。".into());}bytes
    };
    if !pixels.chunks_exact(4).any(|p|p[0].abs_diff(p[2])>20){return Err("自有窗捕获无可辨图像。".into());}
    // Only the owned client, never screen/desktop or another window. Uncompressed BMP, no dependency.
    let mut bmp=Vec::with_capacity(54+pixels.len());bmp.extend(b"BM");bmp.extend(((54+pixels.len())as u32).to_le_bytes());bmp.extend([0;4]);bmp.extend(54u32.to_le_bytes());bmp.extend(40u32.to_le_bytes());bmp.extend(w.to_le_bytes());bmp.extend((-h).to_le_bytes());bmp.extend(1u16.to_le_bytes());bmp.extend(32u16.to_le_bytes());bmp.extend([0;24]);bmp.extend(pixels);
    std::fs::write(dir.join("Aqua-own-desk-menu.bmp"),bmp).map_err(|e|e.to_string())?;Ok([w,h])
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_verify(app: tauri::AppHandle, passed: bool, stage: String) {
    if verifying() {
        if std::env::args().any(|a|a=="--with-own-desk-check") {
            let valid=app.state::<DesktopHostState>().preview_air_ball&&packaged_own_desk_check();
            let receipt=valid.then(scratch_review_profile).flatten().filter(|_|stage.len()<=32768).and_then(|dir|std::fs::write(dir.join("own-desk-result.json"),serde_json::json!({"passed":passed,"report":stage}).to_string()).ok());
            println!("desktop verification {} packaged own desk",passed&&receipt.is_some());app.exit(if passed&&receipt.is_some(){0}else{1});return;
        }
        if std::env::args().any(|a|a=="--with-editor-routing") && !toy_check(){
            let valid=app.state::<DesktopHostState>().preview_air_ball && packaged_editor_routing_check();
            let receipt=valid.then(scratch_review_profile).flatten().filter(|_|stage.len()<=32768).and_then(|dir|{
                std::fs::write(dir.join("editor-route-result.json"),serde_json::json!({"passed":passed,"report":stage}).to_string()).ok()
            });
            println!("desktop verification {} packaged editor routing",passed&&receipt.is_some());
            app.exit(if passed&&receipt.is_some(){0}else{1});return;
        }
        if packaged_air_ball_check() || packaged_body_check(){
            let result=packaged_review_profile().filter(|_|stage.len()<=32768).and_then(|dir|{
                let json=serde_json::json!({"passed":passed,"report":stage});
                std::fs::write(dir.join(if packaged_body_check(){"body-touch-result.json"}else{"air-ball-result.json"}),json.to_string()).ok()
            });
            if result.is_none(){app.exit(1);return;}
        }
        println!("desktop verification {passed} {stage}");
        app.exit(if passed { 0 } else { 1 });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(feature = "desktop-tauri")]
    #[test]
    fn privacy_pause_rejects_displacement_and_clears_context() {
        let state = DesktopHostState::new_ephemeral();
        let call = |dnd_active| CareSignalInput {
            app_category: AppCategory::Media,
            continuous_typing_secs: 0,
            dnd_active,
            fullscreen_active: true,
            privacy_paused: false,
        };
        {
            let mut ctl = state.control.lock().unwrap();
            ctl.visible = true;
            ctl.allowed = true;
        }
        observe(&state, state.care_tick(call(false)).unwrap(), false).unwrap();
        assert!(
            state
                .control
                .lock()
                .unwrap()
                .observation([0., 1.])
                .fullscreen
        );
        observe(&state, state.care_tick(call(true)).unwrap(), true).unwrap();
        let observation = state.control.lock().unwrap().observation([0., 1.]);
        assert!(
            !observation.allow_motion && !observation.fullscreen && observation.category.is_none()
        );
    }

    #[test]
    fn fixed_assets_only() {
        let package = PathBuf::from("models");
        assert!(desktop_model("../private", Some(package.clone()), false).is_err());
        assert_eq!(
            desktop_model("chibi", Some(package.clone()), false).unwrap(),
            package.join("chibi.glb")
        );
        assert_eq!(
            desktop_model("mature", None, true).unwrap(),
            model_path("mature").unwrap()
        );
        assert!(model_path("../../private").is_err());
        assert!(verification_asset("mature", "../test").is_err());
        assert!(verification_asset("chibi", "m_17")
            .unwrap()
            .ends_with("aqua_chibi_m_17.glb"));
        for name in ["mature", "chibi"] {
            assert!(model_path(name)
                .unwrap()
                .ends_with(format!("aqua_{name}_v1.glb")));
        }
    }

    #[test]
    fn work_area_round_trip_including_negative_origins() {
        let project = |pos, goal| placement([-1920, -40], [1920, 1040], [420, 520], pos, goal);
        let (pos, p) = project([0, 0], Some([1., 0.])).unwrap();
        assert_eq!(pos, [-420, -40]);
        assert_eq!(project(pos, None).unwrap().1, p);
        assert_eq!(project(pos, Some([0., 1.])).unwrap().0, [-1920, 480]);
        assert!(project(pos, Some([-0.01, 1.])).is_err());
        assert!(project(pos, Some([0., f64::NAN])).is_err());
        assert_eq!(
            placement([0; 2], [200; 2], [500; 2], pos, Some([1.; 2]))
                .unwrap()
                .0,
            [0; 2]
        );
    }
}
