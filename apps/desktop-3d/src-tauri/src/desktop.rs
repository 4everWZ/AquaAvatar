#[cfg(feature = "desktop-tauri")]
pub(crate) const PREVIEW_ID: &str = "local.aqua.desktop3d.preview";
#[cfg(feature = "desktop-tauri")]
const COMBINED_Q_DESK_SHA:&str="27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d";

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
use tauri::{Manager, State, Window};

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
#[tauri::command]
pub fn desktop_passive_attention(window: Window, state: State<'_, DesktopHostState>) -> bool {
    if window.label() != "main" || window.is_visible().ok() != Some(true) {
        return false;
    }
    let free = state.control.lock().is_ok_and(|ctl| {
        ctl.visible && ctl.lively == Some(true) && !ctl.blocked
            && !ctl.context.is_some_and(|c| c.fullscreen || c.sustained_typing)
    });
    // Only this application's registered conversation; once per recognized gesture.
    free && state.chat.desktop_idle_busy() == Some(false) && state.readback.idle_busy() == Some(false)
        && window.app_handle().get_webview_window("bubble").is_none_or(|b| {
            b.is_visible().ok() == Some(false) || b.is_minimized().ok() == Some(true)
        })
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

#[path = "desktop_assets.rs"]
mod assets;
#[cfg(feature = "desktop-tauri")]
#[path = "desktop_package_profiles.rs"]
mod package_profiles;
use assets::model_path;
#[cfg(feature = "desktop-tauri")]
use assets::{local_dir, packaged_models};
#[cfg(feature = "desktop-tauri")]
pub(super) use assets::{DeskLoad, ordinary_idle_epoch};
#[cfg(feature = "desktop-tauri")]
use aqua_companion::desk_lease::DeskProfile;
#[path = "desktop_verification.rs"]
mod verification;
#[cfg(feature = "desktop-tauri")]
#[path = "desktop_walk_verification.rs"]
pub(crate) mod walk_verification;
#[cfg(feature = "desktop-tauri")]
#[path = "desktop_walking_profile.rs"]
mod walking_profile;
#[cfg(feature = "desktop-tauri")]
#[path = "desktop_model_chart.rs"]
mod model_chart;
#[cfg(feature = "desktop-tauri")]
#[path = "desktop_rear_hair.rs"]
mod rear_hair;
#[cfg(feature = "desktop-tauri")]
#[path = "desktop_idle_profile.rs"]
mod idle_profile;
#[cfg(feature = "desktop-tauri")]
pub(crate) use verification::{
    verifying, packaged_air_ball_check, packaged_body_check, packaged_editor_routing_check,
    packaged_own_desk_check, packaged_memory_edit_check, readback_check, voice_check,
};
#[cfg(feature = "desktop-tauri")]
pub(super) use verification::idle_resource_trial;
#[cfg(feature = "desktop-tauri")]
use verification::{
    toy_check, leaf_hold_check, air_ball_check, desk_chat_check, desk_chat_fixture,
    memory_budget_fixture, packaged_texture_pixel_check, packaged_resource_check,
    awake_sit_trial, idle_lifecycle_trial, idle_activity_trial, memory_edit_check, gesture_support_check,
    packaged_review_profile, natural_play_check, natural_play_touch, image_check,
    live_check, roam_check, surface_preview_requested,
    DESK_CHAT_ENTER, DESK_CHAT_RETURN,
};
// The command wrappers remain here: the existing Tauri registration path and
// argument decoding stay unchanged; the private verification module owns the work.
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_resource_probe(app:tauri::AppHandle,window:Window,state:State<'_,DesktopHostState>,action:String)->Result<serde_json::Value,String>{
    verification::desktop_resource_probe(app,window,state,action)
}

#[cfg(feature = "desktop-tauri")]
fn air_ball_available(state:&DesktopHostState)->bool{state.preview_air_ball || air_ball_check()}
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
    if std::env::args().any(|a|a=="--with-anatomical-touch")&&(app.config().identifier!=PREVIEW_ID||!verification::anatomical_touch_check()){
        return Err("Anatomical touch requires its exact isolated non-input preview fixture.".into());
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
    if std::env::args().any(|a|a=="--with-awake-sit")&&(app.config().identifier!=PREVIEW_ID||!awake_sit_trial()){return Err("Awake sit requires its own private non-input resource observer.".into());}
    if walk_verification::requested(){walk_verification::prepare(&app.config().identifier)?;}
    let idle_args=std::env::args().skip(1).collect::<Vec<_>>();
    let idle_observer=idle_profile::observer_admitted(&app.config().identifier,&idle_args);
    if idle_profile::requested_observer()&&!idle_observer{return Err("仅隔离非输入试用包可观察普通空闲配置。".into());}
    let mut host = DesktopHostState::new_ephemeral();
    package_profiles::configure(&mut host,&app.config().identifier,idle_observer)?;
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
    // A no-argument preview on our never-activated scratch desktop runs the
    // ordinary clock, storage format, UI and renderer. Isolate only its files.
    let scratch_data = if !verifying() && app.config().identifier == PREVIEW_ID
        && super::bubble_edge::host::on_named_scratch_desktop() {
        Some(verification::scratch_review_profile()
            .ok_or("普通入口验收缺少隔离数据目录")?.join("ordinary-state"))
    } else { None };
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
            ChatStore::desktop(match &scratch_data { Some(p) => p.clone(), None => app.path().app_local_data_dir()? }, None)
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
    #[cfg(target_os="windows")]
    {
        let main=app.get_webview_window("main").ok_or("缺少主窗口")?;
        crate::interaction::protect_pet_shell(&main)?;
    }
    let home_fixture=super::bubble_edge::host::check() && std::env::args().any(|a|a=="--with-home-entry") && super::bubble_edge::host::private_test_desktop();
    let home_path=scratch_data.or_else(||app.path().app_local_data_dir().ok()).map(|p|p.join("home-workbench.json"));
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
    if walk_verification::requested()||idle_observer{
        let window=app.get_webview_window("main").ok_or("缺少隔离验收主窗")?;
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

// The native command surface remains in the desktop adapter; the actual
// byte resolution, certification and load transaction belong to assets.
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn navigation_weights(state:State<'_,DesktopHostState>) -> Result<serde_json::Value, String> {
    assets::navigation_weights(state)
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_begin_load(window:Window,state:State<'_,DesktopHostState>,form:String)->Result<u64,String>{
    assets::avatar_begin_load(window,state,form)
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_asset(window:Window,state:State<'_,DesktopHostState>,form: String,model_epoch:Option<u64>) -> Result<tauri::ipc::Response, String> {
    assets::avatar_asset(window,state,form,model_epoch)
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_mature_floor_rest_chart(window:Window,state:State<'_,DesktopHostState>,model_epoch:u64)->Result<tauri::ipc::Response,String>{
    assets::avatar_mature_floor_rest_chart(window,state,model_epoch)
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_q_rear_hair_chart(window:Window,state:State<'_,DesktopHostState>,model_epoch:u64)->Result<tauri::ipc::Response,String>{
    assets::avatar_q_rear_hair_chart(window,state,model_epoch)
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
    assets::avatar_form(app,window,state,form,model_epoch)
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
    let start=walk_verification::placement_begin(target);
    let result=position(&window,target);
    walk_verification::placement_end(&window,&state,target,start,&result);
    result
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
    let monitors=window.available_monitors().unwrap_or_default();
    let areas: Vec<_> = monitors.iter().map(area_of).collect();
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let workspace =
        navigation_workspace(&areas, current, [pos.x, pos.y], [size.width, size.height])?;
    let layout=window.state::<DesktopHostState>().own_drag.lock().map_err(|_|"布局不可用。")?.layout;
    Ok((super::interaction::content_workspace(window,workspace,[size.width,size.height],layout,&monitors),[size.width,size.height],[pos.x,pos.y]))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn toy_scale(window:Window,physical:Option<bool>)->Result<serde_json::Value,String>{
    if window.label()!="main" { return Err("仅主窗口能显示玩具。".into()); }
    let (work,size,pos)=play_workspace(&window)?;
    let ratios=toy_view(work.size,size)?;
    if physical==Some(true){
        let (_,point)=placement(work.origin,work.size,size,pos,None)?;
        let travel_px=work.size[0].saturating_sub(size[0]);
        return Ok(serde_json::json!({"ratios":ratios,"point":point,"travelPx":travel_px}));
    }
    Ok(serde_json::json!(ratios))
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
        "actionCheck": std::env::args().any(|a| a == "--verify-actions"),
        "ledgeTraceCheck":toy_check() && super::ledge_fixture::enabled() && std::env::args().any(|v|v=="--with-rendered-surface-trace"),
        "ledgeCadenceCheck":toy_check() && super::ledge_fixture::enabled() && std::env::args().any(|v|v=="--with-single-view-cadence"),
        "recordingCheck":super::bubble_edge::host::check() && std::env::args().any(|a|a=="--with-short-recording") && super::bubble_edge::host::on_named_non_input_scratch_desktop(),
        "observeMotion": std::env::args().any(|a| a == "--observe-motion"),
        "arrivalTolerance": aqua_companion::autonomy::MOTION_ARRIVAL_TOLERANCE,
        "chat": state.chat.action(1, "state", "")?,
    });
    // Scene verification switches have separate admission checks; keep this group outside the base status packet.
    if let (Some(base),serde_json::Value::Object(scene))=(result.as_object_mut(),serde_json::json!({
        "gestureSupportRig":gesture_support_check(),"leafHoldCheck":leaf_hold_check(),"ownDeskCandidate":state.preview_air_ball,"airBallAvailable":air_ball_available(&state),"airBallCheck":air_ball_check() || (state.preview_air_ball && packaged_air_ball_check()),"ownAirJourneyCheck":(air_ball_check() || (state.preview_air_ball && packaged_air_ball_check())) && std::env::args().any(|a|a=="--with-own-hand-journey"),"airBallLocalSheet":air_ball_check() || (state.preview_air_ball && packaged_review_profile().is_some()), "toyCheck": toy_check(), "heldDragResponseCheck":state.preview_air_ball && verification::held_drag_response_check(),"editorRoutingCheck":toy_check() && std::env::args().any(|a|a=="--with-editor-routing") || state.preview_air_ball && packaged_editor_routing_check(), "ledgeSupportCheck":toy_check() && super::ledge_fixture::enabled(), "contactSurfaceCheck": toy_check() && std::env::args().any(|a|a=="--with-contact-surface"), "selfPlayCheck":natural_play_check(), "interruptPlayCheck":natural_play_touch(), "poseCheck": std::env::args().any(|a| a == "--verify-poses")
    })) {base.extend(scene);}
    // This opt-in is visual-only, confined to the audited isolated executable.
    result["figureFinish"] = if app.config().identifier == PREVIEW_ID && state.preview_air_ball && std::env::args().any(|a| a == "--figure-finish=skin-contact") { "skin-contact" } else { "painted" }.into();
    result["directBallPointerCheck"]=(state.preview_air_ball && verification::direct_ball_pointer_check()).into();
    result["anatomicalTouchCheck"]=(state.preview_air_ball && verification::anatomical_touch_check()).into();
    result["anatomicalTouchLivePath"]=(state.preview_air_ball && verification::anatomical_touch_live_path()).into();
    let cheek_check=app.config().identifier==PREVIEW_ID&&state.preview_air_ball&&verification::anatomical_cheek_path()
        &&walking_profile::rounded_family(state.anatomical_rest_profile);
    result["cheekPhraseCheck"]=cheek_check.into();
    if cheek_check{
        let gate=state.desk_load.lock().map_err(|_|"Cannot read private cheek model generation")?;
        result["cheekPhraseLoad"]=match gate.committed_binding(){
            Some((epoch,_))=>serde_json::json!({"epoch":epoch,"form":if gate.committed_form("mature"){"mature"}else if gate.committed_form("chibi"){"chibi"}else{"unknown"}}),
            _=>serde_json::Value::Null,
        };
    }
    result["anatomicalReadingPage"]=(app.config().identifier==PREVIEW_ID && state.preview_air_ball && verification::anatomical_touch_live_path() && walking_profile::rounded_family(state.anatomical_rest_profile) && std::env::var("AQUA_VERIFY_MATURE_READING_PAGE").as_deref()==Ok("1")).into();
    result["anatomicalPassiveLivePath"]=(state.preview_air_ball && verification::anatomical_touch_live_path() && std::env::var("AQUA_ANATOMICAL_PASSIVE_PATH").ok().as_deref()==Some("1")).into();
    result["qCourtesyCandidate"]=(state.preview_air_ball && verification::anatomical_touch_live_path() && walking_profile::rounded_family(state.anatomical_rest_profile) && std::env::var("AQUA_ANATOMICAL_PASSIVE_PATH").as_deref()==Ok("1") && std::env::var("AQUA_ANATOMICAL_PASSIVE_BROWSER").as_deref()==Ok("1") && std::env::var("AQUA_VERIFY_Q_COURTESY").as_deref()==Ok("1")).into();
    result["anatomicalQAffection"]=(state.preview_air_ball && verification::anatomical_touch_live_path() && walking_profile::rounded_family(state.anatomical_rest_profile) && std::env::var("AQUA_ANATOMICAL_PASSIVE_PATH").as_deref()==Ok("1") && std::env::var("AQUA_ANATOMICAL_PASSIVE_BROWSER").as_deref()==Ok("1") && std::env::var("AQUA_VERIFY_Q_AFFECTION").as_deref()==Ok("1")).into();
    result["anatomicalPassiveDiagnostic"]=(state.preview_air_ball && verification::anatomical_touch_live_path() && std::env::var("AQUA_ANATOMICAL_PASSIVE_PATH").ok().as_deref()==Some("1") && std::env::var("AQUA_ANATOMICAL_PASSIVE_DIAGNOSTIC").ok().as_deref()==Some("1")).into();
    result["anatomicalPassiveBrowser"]=(state.preview_air_ball && verification::anatomical_passive_browser_path()).into();
    if state.mature_floor_rest{
        if let Some(digest)=state.walking_profile.or(state.anatomical_rest_profile).filter(|p|walking_profile::rounded_family(Some(*p))).and_then(|p|walking_profile::model_digest(p,"mature")){
            result["matureFloorRest"]=serde_json::json!({"enabled":true,"modelSha256":digest,"chartSha256":model_chart::FLOOR_REST_SHA});
        }
    }
    if let Some(profile)=state.anatomical_rest_profile{result["anatomicalRestProfile"]=profile.into();}
    result["groundWalkCheck"]=walk_verification::status(&app.config().identifier,&state);
    if let Some(profile)=state.walking_profile{
        result["walkingProfile"]=profile.into();
        let args=std::env::args().skip(1).collect::<Vec<_>>();
        result["ordinaryBodyPackage"]=idle_profile::normal_args(&args).into();
        let classic=rear_hair::classic(&args);
        if state.reviewed_rear_hair||classic{result["rearHairPaint"]=serde_json::json!({"available":state.reviewed_rear_hair,"enabled":state.reviewed_rear_hair&&!classic,"classic":classic,"chartSha256":rear_hair::CHART_SHA,"quietIdleTrial":state.rear_hair_quiet_idle_trial});}
    }
    if state.walking_profile.is_some()&&walk_verification::package_admitted(&app.config().identifier)&&walk_verification::desk_admitted(&app.config().identifier){
        let ctl=state.control.lock().map_err(|_|"Cannot read private owner control")?;
        result["walkOwnerControl"]=serde_json::json!({"generation":ctl.generation,"visible":ctl.visible,"allowed":ctl.allowed});
    }
    if state.ordinary_idle_profile{
        if let Some(profile)=if state.ordinary_idle_dual{idle_profile::dual_for_walking(state.walking_profile)}else{Some(idle_profile::PROFILE)}{result["idleProfile"]=profile.into();}
    }
    if state.idle_package_observer{result["idlePackageObserver"]=true.into();
        result["walkReadHandoff"]=(state.ordinary_idle_profile&&walking_profile::rounded_family(state.walking_profile)&&std::env::var("AQUA_VERIFY_WALK_READ_HANDOFF").as_deref()==Ok("1")).into();
    }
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
    result["awakeSitCheck"]=(state.preview_air_ball&&awake_sit_trial()).into();
    result["cranialCostCheck"]=(state.preview_air_ball&&verification::cranial_cost_trial()).into();
    result["floorSitCheck"]=(state.preview_air_ball&&awake_sit_trial()&&std::env::var("AQUA_VERIFY_FLOOR_SIT").as_deref()==Ok("1")).into();
    result["resourceSampledTextures"]=(state.preview_air_ball&&packaged_resource_check()&&std::env::args().any(|a|a=="--with-sampled-textures")&&!std::env::args().any(|a|a=="--with-idle-30hz")).into();
    result["texturePixelsCheck"]=(state.preview_air_ball&&packaged_texture_pixel_check()).into();
    let desk_reload = state.preview_air_ball && packaged_own_desk_check() && std::env::args().any(|a|a=="--with-own-desk-reload");
    result["deskReloadCheck"]=desk_reload.into();
    if state.mature_desk_trial{
        result["matureDeskTrial"]=true.into();
        result["matureDeskTicket"]=serde_json::to_value(state.chat.desktop_desk_view(1)?).map_err(|_|"无法读取常规版诊断桌状态。")?;
    }
    // Ordinary consumer receives only its existing status capability. The native load/ticket
    // witness is still restricted to the non-input packaged desk verifier, as before.
    result["combinedQDeskPackage"]=state.combined_q_desk_package.into();
    if state.combined_q_desk_trial||(state.combined_q_desk_package&&(packaged_own_desk_check()||walk_verification::desk_admitted(&app.config().identifier))){
        result["combinedQDeskTrial"]=state.combined_q_desk_trial.into();
        let gate=state.desk_load.lock().map_err(|_|"无法读取整身Q装载状态。")?;
        result["combinedQDeskLoad"]=match gate.committed_binding(){
            Some((epoch,profile))=>serde_json::json!({"model_epoch":epoch,"profile":profile}),
            _=>serde_json::Value::Null,
        };
        result["combinedQDeskTicket"]=serde_json::to_value(state.chat.desktop_desk_view(1)?).map_err(|_|"无法读取整身Q小桌状态。")?;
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
    let idle_epoch=ordinary_idle_epoch(&app.state::<DesktopHostState>());
    let idle_interaction=super::bubble::idle_interaction(&app);
    let idle_window_visible=idle_epoch.is_some()&&window.is_visible().ok()==Some(true);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<DesktopHostState>();
        let mode = *state.control.lock().map_err(|_| "无法读取桌面授权。")?;
        if mode.generation != generation {
            return Err("已撤回桌面授权。".to_owned());
        }
        if verifying()
            && !roam_check() && !toy_check() && !packaged_air_ball_check() && !walk_verification::requested() && !state.idle_package_observer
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
        if state.ordinary_idle_profile{
            // Exact native loaded generation, current permission and own operation evidence.
            if let Some(g)=idle_epoch.filter(|g|Some(*g)==ordinary_idle_epoch(&state)){
                result["idleModelEpoch"]=g.into();
                if let Some(busy)=idle_interaction{result["idleInteraction"]=(busy||!idle_window_visible||!point[1].is_finite()||point[1]<0.998||!current.visible||current.blocked||state.chat.desktop_idle_busy()!=Some(false)||state.readback.idle_busy()!=Some(false)).into();}
            }
        }else if let Some(busy)=idle_interaction {result["idleInteraction"]=busy.into();}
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
    window: Window,
    state: State<'_, DesktopHostState>,
    action: aqua_companion::reading::ReadingAction,
    revision: u64,
    model_epoch: Option<u64>,
) -> Result<aqua_companion::life::LifeSnapshot, String> {
    use aqua_companion::reading::ReadingAction;
    if window.label()!="main"{return Err("仅主窗口能确认阅读动作。".into());}
    // Only a committed actual model can report ordinary preparation; a new
    // form load may not interleave with this life revision acknowledgement.
    let _binding=if state.preview_air_ball&&!verifying()&&matches!(&action,ReadingAction::TakeBook|ReadingAction::BeginReading{..}){
        let gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
        if gate.committed(model_epoch.ok_or("缺少阅读形态代际。")?).is_none(){return Err("阅读形态已变化。".into());}
        Some(gate)
    }else{None};
    if !verifying()&&matches!(&action,ReadingAction::Progress{..}){return Err("尚无实际内容阅读回执。".into());}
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
        (Some(QCombinedDualArm),None|Some(false),Some(QCombinedDualArm))=>Some(QCombinedDualArm),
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
    assert_eq!(admitted_desk_profile(Some(QCombinedDualArm),Some(false),Some(QCombinedDualArm)),Some(QCombinedDualArm));
    assert_eq!(admitted_desk_profile(Some(QCombinedDualArm),None,Some(QCombinedDualArm)),Some(QCombinedDualArm));
    assert_eq!(admitted_desk_profile(Some(QCombinedDualArm),Some(true),Some(QCombinedDualArm)),None);
    assert_eq!(admitted_desk_profile(Some(QCombinedDualArm),Some(true),None),None);
    assert_eq!(admitted_desk_profile(Some(QCombinedDualArm),None,Some(QRepairedDualArm)),None);
    assert_eq!(admitted_desk_profile(Some(QRepairedDualArm),None,Some(QCombinedDualArm)),None);
    assert_eq!(admitted_desk_profile(Some(MatureSingleArm),None,Some(QCombinedDualArm)),None);
    assert_eq!(admitted_desk_profile(None,None,Some(QCombinedDualArm)),None);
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
    if action=="stroll" && walk_verification::requested(){
        let seed=walk_verification::seed(window,state,point)?;
        return state.chat.verify_desktop_stroll_with_seed(1,control.observation(point),seed);
    }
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
    verification::desktop_pose_sheet(window,png,kind)
}

#[cfg(all(feature="desktop-tauri",target_os="windows"))]
#[tauri::command]
pub async fn verify_anatomical_mouse(window:Window,state:State<'_,DesktopHostState>,action:String,point:[f64;2])->Result<serde_json::Value,String>{
    verification::anatomical_mouse(window,state,action,point).await
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn verify_own_desk_menu(window:Window,state:State<'_,DesktopHostState>)->Result<[i32;2],String>{
    verification::verify_own_desk_menu(window,state)
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_verify(app: tauri::AppHandle, window:Window, state:State<'_,DesktopHostState>, passed: bool, stage: String) {
    if walk_verification::requested(){walk_verification::complete(&app,&window,&state,passed,&stage);return;}
    verification::desktop_verify(app,passed,stage)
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
