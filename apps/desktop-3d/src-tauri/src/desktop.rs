use std::path::PathBuf;

#[cfg(feature = "desktop-tauri")]
pub(crate) const PREVIEW_ID: &str = "local.aqua.desktop3d.preview";
#[cfg(feature = "desktop-tauri")]
const COMBINED_Q_DESK_SHA:&str="27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d";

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
use verification::verification_asset;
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
    combined_q_desk_trial_check,
    memory_budget_fixture, packaged_texture_pixel_check, packaged_resource_check,
    awake_sit_trial, idle_lifecycle_trial, idle_activity_trial, memory_edit_check, gesture_support_check,
    packaged_review_profile, natural_play_check, natural_play_touch, image_check,
    live_check, roam_check, surface_preview_requested, preview_surface_asset,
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

// A distribution marker describes this one certified packaged model. It is not a
// developer override, a diagnostic flag, a user permission setting or a model path.
#[cfg(feature = "desktop-tauri")]
fn combined_q_package_request(id:&str,exe:&std::path::Path,args:&[String],private_desk_check:bool)->bool{
    if id!=PREVIEW_ID||!exe.file_name().is_some_and(|n|n.eq_ignore_ascii_case("Aqua.exe")){return false;}
    let Some(filtered)=rear_hair::strip_classic(args)else{return false;};
    if rear_hair::classic(args)&&(idle_profile::observer_args(&filtered)||walk_verification::desk_args(&filtered)&&!walk_verification::package_args(&filtered)){return false;}
    let args=filtered.as_slice();
    let finish_flag = "--figure-finish=skin-contact";
    if idle_profile::normal_args(args){return true;}
    // The same normal package admission may be observed using the ORIGINAL guarded
    // desk verifier. It never accepts the separate combined trial flag or mixed modes.
    if private_desk_check && (walk_verification::desk_args(args)||walk_verification::package_args(args)||idle_profile::observer_args(args)){return true;}
    let ordinary=["--verify-actions","--require-isolated-preview","--with-editor-routing","--with-own-desk-check"];
    let count = ordinary.len() + usize::from(args.iter().any(|a|a==finish_flag));
    private_desk_check&&args.len()==count&&ordinary.iter().all(|flag|args.iter().any(|a|a==flag))
}
#[cfg(feature = "desktop-tauri")]
fn combined_q_marker_matches(bytes:&[u8])->bool{
    #[derive(serde::Deserialize)]
    #[serde(rename_all="camelCase",deny_unknown_fields)]
    struct Marker{profile:DeskProfile,model_sha256:String}
    if bytes.len()>512{return false;}
    matches!(serde_json::from_slice::<Marker>(bytes),Ok(m) if m.profile==DeskProfile::QCombinedDualArm&&m.model_sha256==COMBINED_Q_DESK_SHA)
}
#[cfg(feature = "desktop-tauri")]
fn combined_q_packaged_marker(id:&str,exe:&std::path::Path,args:&[String],private_desk_check:bool)->bool{
    combined_q_package_request(id,exe,args,private_desk_check)&&combined_q_marker_in_package(exe)
}
#[cfg(feature = "desktop-tauri")]
fn combined_q_marker_in_package(exe:&std::path::Path)->bool{
    use std::io::Read;
    let Some(parent)=exe.parent().and_then(|p|p.canonicalize().ok())else{return false;};
    let models=parent.join("models");
    // No alternate model directory, redirected directory or unbundled development asset.
    if models.canonicalize().ok().as_deref()!=Some(models.as_path()){return false;}
    for name in ["chibi.glb","mature.glb","navigation-policy.json"]{
        if !std::fs::symlink_metadata(models.join(name)).ok().is_some_and(|m|m.is_file()&&m.len()>0){return false;}
    }
    let marker=models.join("desk-profile.json");
    if !std::fs::symlink_metadata(&marker).ok().is_some_and(|m|m.is_file()&&m.len()<=512){return false;}
    let Ok(file)=std::fs::File::open(marker)else{return false;};
    let mut bytes=Vec::with_capacity(513);
    file.take(513).read_to_end(&mut bytes).is_ok()&&combined_q_marker_matches(&bytes)
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn combined_q_desk_marker_is_exact_bounded_and_package_only(){
    use std::path::Path;
    let exe=Path::new("Aqua.exe");let dev=Path::new("aqua-desktop-3d.exe");
    let ordinary=["--verify-actions","--require-isolated-preview","--with-editor-routing","--with-own-desk-check"].map(str::to_owned).to_vec();
    let valid= format!(r#"{{"profile":"q_combined_dual_arm","modelSha256":"{}"}}"#,COMBINED_Q_DESK_SHA);
    assert!(combined_q_marker_matches(valid.as_bytes()));
    let mut limit=valid.clone();limit.push_str(&" ".repeat(512-limit.len()));
    assert!(combined_q_marker_matches(limit.as_bytes()));limit.push(' ');assert!(!combined_q_marker_matches(limit.as_bytes()));
    for invalid in [String::new(),"{}".into(),"null".into(),"[]".into(),"{".into(),valid.replace("q_combined_dual_arm","q_repaired_dual_arm"),valid.replace("q_combined_dual_arm","mature_single_arm"),valid.replace(COMBINED_Q_DESK_SHA,"wrong"),valid.replace(COMBINED_Q_DESK_SHA,&COMBINED_Q_DESK_SHA.to_uppercase()),valid.replace("modelSha256","model_sha256"),valid.replace("}",",\"other\":true}"),valid.replace("}",",\"profile\":\"q_combined_dual_arm\"}"),valid.replace("}",",\"modelSha256\":\"bad\"}")]{
        assert!(!combined_q_marker_matches(invalid.as_bytes()),"unexpected marker: {invalid}");
    }
    assert!(!combined_q_marker_matches(&[0xff,0xfe]));
    assert!(combined_q_package_request(PREVIEW_ID,exe,&[],false));
    assert!(combined_q_package_request(PREVIEW_ID,exe,&["--full-rate".into()],false));
    assert!(combined_q_package_request(PREVIEW_ID,exe,&["--full-rate".into(),"--figure-finish=skin-contact".into()],false));
    let observer=["--verify-actions","--require-isolated-preview","--with-idle-package-observer"].map(str::to_owned).to_vec();
    assert!(combined_q_package_request(PREVIEW_ID,exe,&observer,true));assert!(!combined_q_package_request(PREVIEW_ID,exe,&observer,false));
    assert!(combined_q_package_request(PREVIEW_ID,exe,&ordinary,true));
    let finish = "--figure-finish=skin-contact".to_owned();
    assert!(combined_q_package_request(PREVIEW_ID,exe,std::slice::from_ref(&finish),false));
    let mut finishing_desk=ordinary.clone();finishing_desk.push(finish.clone());
    assert!(combined_q_package_request(PREVIEW_ID,exe,&finishing_desk,true));
    assert!(!combined_q_package_request(PREVIEW_ID,exe,&[finish.clone(),finish],false));
    assert!(!combined_q_package_request(PREVIEW_ID,exe,&ordinary,false));
    assert!(!combined_q_package_request("local.aqua.desktop3d",exe,&[],false));
    assert!(!combined_q_package_request(PREVIEW_ID,dev,&[],false));
    for extra in ["--with-combined-q-desk-trial","--with-mature-desk-trial","--with-own-desk-chat","--with-own-desk-reload","--verify-model=r18_flow","--legacy-model","--verify-jetson"]{
        let mut mixed=ordinary.clone();mixed.push(extra.into());assert!(!combined_q_package_request(PREVIEW_ID,exe,&mixed,true));
        assert!(!combined_q_package_request(PREVIEW_ID,exe,&[extra.into()],false));
    }
    assert!(!combined_q_package_request(PREVIEW_ID,exe,&ordinary[1..],true));
    let classic="--classic-paint".to_owned();
    assert!(combined_q_package_request(PREVIEW_ID,exe,std::slice::from_ref(&classic),false));
    assert!(combined_q_package_request(PREVIEW_ID,exe,&[classic.clone(),"--full-rate".into()],false));
    assert!(!combined_q_package_request(PREVIEW_ID,exe,&[classic.clone(),"--figure-finish=skin-contact".into()],false));
    let mut idle_classic=observer.clone();idle_classic.push(classic.clone());
    assert!(!combined_q_package_request(PREVIEW_ID,exe,&idle_classic,true));
    let mut rollback=ordinary.clone();rollback.push(classic.clone());
    assert!(combined_q_package_request(PREVIEW_ID,exe,&rollback,true));
    assert!(!combined_q_package_request(PREVIEW_ID,exe,&rollback,false));
    rollback.push(classic.clone());assert!(!combined_q_package_request(PREVIEW_ID,exe,&rollback,true));
    assert!(!combined_q_package_request("local.aqua.desktop3d",exe,&[classic],false));
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn combined_q_desk_reads_only_adjacent_bounded_marker(){
    let root=std::env::temp_dir().join(format!("aqua-desk-profile-test-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    let models=root.join("models");std::fs::create_dir_all(&models).unwrap();
    let exe=root.join("Aqua.exe");let marker=models.join("desk-profile.json");
    struct Cleanup(PathBuf);
    impl Drop for Cleanup{fn drop(&mut self){
        for n in ["chibi.glb","mature.glb","navigation-policy.json","desk-profile.json"]{let _=std::fs::remove_file(self.0.join("models").join(n));}
        let _=std::fs::remove_dir(self.0.join("models"));let _=std::fs::remove_dir(&self.0);
    }}
    let _cleanup=Cleanup(root);
    for n in ["chibi.glb","mature.glb","navigation-policy.json"]{std::fs::write(models.join(n),b"fixture").unwrap();}
    let good=format!(r#"{{"profile":"q_combined_dual_arm","modelSha256":"{}"}}"#,COMBINED_Q_DESK_SHA);
    assert!(!combined_q_packaged_marker(PREVIEW_ID,&exe,&[],false));
    std::fs::write(&marker,&good).unwrap();assert!(combined_q_packaged_marker(PREVIEW_ID,&exe,&[],false));
    assert!(!combined_q_packaged_marker("local.aqua.desktop3d",&exe,&[],false));
    let too_big=format!("{}{}",good," ".repeat(513-good.len()));std::fs::write(&marker,too_big).unwrap();
    assert!(!combined_q_packaged_marker(PREVIEW_ID,&exe,&[],false));
    std::fs::write(&marker,&good).unwrap();std::fs::remove_file(models.join("mature.glb")).unwrap();
    assert!(!combined_q_packaged_marker(PREVIEW_ID,&exe,&[],false));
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
    host.idle_package_observer=idle_observer;
    host.preview_air_ball = app.config().identifier == PREVIEW_ID && packaged_models().is_some();
    if host.preview_air_ball{
        let args=std::env::args().skip(1).collect::<Vec<_>>();
        host.combined_q_desk_package=std::env::current_exe().ok().is_some_and(|exe|
            combined_q_packaged_marker(&app.config().identifier,&exe,&args,!args.is_empty()&&(packaged_own_desk_check()||walk_verification::desk_admitted(&app.config().identifier)||walk_verification::package_admitted(&app.config().identifier)||idle_observer)));
        host.walking_profile=if host.combined_q_desk_package{std::env::current_exe().ok().and_then(|exe|walking_profile::admitted(&exe))}else{None};
        // The guarded mouse observer reads the actual paired rig for its existing
        // seated-grip solve only. It cannot authorize walking, a desk, or idle cadence.
        if verification::anatomical_touch_live_path(){
            host.anatomical_rest_profile=std::env::current_exe().ok().and_then(|exe|{
                (exe.file_name().is_some_and(|n|n.eq_ignore_ascii_case("Aqua.exe"))&&combined_q_marker_in_package(&exe))
                    .then(||walking_profile::admitted(&exe)).flatten()
            });
        }
        // Optional garment calibration, not a desk or walking grant. The existing floor witness
        // can read the same reviewed package. Every actual model load is checked again below.
        let floor_witness=awake_sit_trial()&&std::env::var("AQUA_VERIFY_FLOOR_SIT").as_deref()==Ok("1");
        if host.walking_profile==Some(walking_profile::CONTACT_PHASE_ROUNDED)||floor_witness{
            host.mature_floor_rest=std::env::current_exe().ok().is_some_and(|exe|{
                let pair=host.walking_profile.or_else(||(floor_witness&&combined_q_marker_in_package(&exe)).then(||walking_profile::admitted(&exe)).flatten());
                pair==Some(walking_profile::CONTACT_PHASE_ROUNDED)&&model_chart::mature_floor_rest(&exe).is_some()
            });
        }
        if walk_verification::package_args(&args)&&host.walking_profile.is_none(){return Err("此包没有经过复核的普通散步配置。".into());}
        // A research combination is an explicit package artifact, not a new observer flag.
        let rear_trial_marker=host.walking_profile.is_some()&&std::env::current_exe().ok().is_some_and(|exe|idle_profile::rear_trial_marker(&exe,host.walking_profile));
        let chart_ok=host.walking_profile.is_some()&&host.combined_q_desk_package
            && std::env::current_exe().ok().is_some_and(|exe|rear_hair::read_chart(&exe).is_some());
        host.rear_hair_quiet_idle_trial=rear_trial_marker&&chart_ok;
        // Baseline/support never paint; the existing exact private idle observer may use
        // the SAME material path only when both verified package artifacts opt in.
        host.reviewed_rear_hair=chart_ok&&(!idle_observer||host.rear_hair_quiet_idle_trial)
            &&(!walk_verification::requested()||walk_verification::package_args(&args));
        let idle_args=rear_hair::strip_classic(&args);
        let classic=rear_hair::classic(&args);
        let color_allows_idle=if rear_trial_marker{host.rear_hair_quiet_idle_trial&&!classic}else{!host.reviewed_rear_hair||classic};
        let idle=if host.combined_q_desk_package&&color_allows_idle {
            std::env::current_exe().ok().and_then(|exe|idle_args.as_ref().and_then(|a|idle_profile::admitted(&exe,a,idle_observer,host.walking_profile,host.rear_hair_quiet_idle_trial)))
        }else{None};
        host.ordinary_idle_profile=idle.is_some();
        host.ordinary_idle_dual=matches!(idle,Some(idle_profile::DUAL_PROFILE|idle_profile::ROUNDED_DUAL_PROFILE));
    }
    if std::env::args().any(|a| a=="--with-combined-q-desk-trial"){
        if !host.preview_air_ball || !combined_q_desk_trial_check(){
            return Err("整身Q小桌仅在独立的非输入试用桌面上开放。".into());
        }
        host.combined_q_desk_trial=true;
    }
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
        crate::interaction::protect_pet_maximize(&main)?;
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

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn navigation_weights(state:State<'_,DesktopHostState>) -> Result<serde_json::Value, String> {
    let path = packaged_models()
        .unwrap_or_else(|| local_dir().join("models"))
        .join("navigation-policy.json");
    let bytes = std::fs::read(path).map_err(|_| "本机导航权重未生成。")?;
    if state.walking_profile.is_some()&&!walking_profile::verify_navigation(&bytes){return Err("试用散步权重已变更。".into());}
    serde_json::from_slice(&bytes).map_err(|_| "本机导航权重损坏。".into())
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
pub(super) struct DeskLoad{current:Option<(u64,DeskForm,LoadPhase)>,mature_model_read:Option<u64>}
#[cfg(feature = "desktop-tauri")]
impl DeskLoad{
    fn begin(&mut self,f:DeskForm)->Option<u64>{
        let g=self.current.map_or(0,|(old,_,_)|old).checked_add(1)?;
        self.mature_model_read=None;self.current=Some((g,f,LoadPhase::Reserved));Some(g)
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
    fn ordinary_idle_epoch(&self)->Option<u64>{
        match self.current{Some((g,DeskForm::Q,LoadPhase::Committed(Some(DeskProfile::QCombinedDualArm))))=>Some(g),_=>None}
    }
    // The caller has verified the loaded M bytes. Quiet cadence and the optional
    // floor garment remain separate capabilities and never confer a desk.
    fn certify_mature_model_read(&mut self,g:u64)->bool{
        if self.current!=Some((g,DeskForm::Mature,LoadPhase::Ready(None))){return false;}
        self.mature_model_read=Some(g);true
    }
    fn mature_chart_ready(&self,g:u64)->bool{
        self.mature_model_read==Some(g)&&self.current==Some((g,DeskForm::Mature,LoadPhase::Ready(None)))
    }
    fn mature_idle_epoch(&self)->Option<u64>{
        match self.current{Some((g,DeskForm::Mature,LoadPhase::Committed(None))) if self.mature_model_read==Some(g)=>Some(g),_=>None}
    }
    fn committed(&self,g:u64)->Option<Option<DeskProfile>>{
        match self.current{Some((epoch,_,LoadPhase::Committed(p))) if epoch==g=>Some(p),_=>None}
    }
}
#[cfg(feature = "desktop-tauri")]
// Each controller belongs to its measured rig. Both the separate combined trial and
// the exact packaged combined profile reject older Q, Mature, or a changed model.
fn profile_for_digest(form:DeskForm,sha:&str,isolated_mature_trial:bool,combined_q_profile:bool)->Option<DeskProfile>{
    if combined_q_profile{
        return (!isolated_mature_trial&&form==DeskForm::Q&&sha==COMBINED_Q_DESK_SHA).then_some(DeskProfile::QCombinedDualArm);
    }
    match (form,sha) {
        (DeskForm::Q,"6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4")=>Some(DeskProfile::QRepairedDualArm),
        (DeskForm::Mature,"95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe") if isolated_mature_trial=>Some(DeskProfile::MatureSingleArm),
        _=>None,
    }
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn ordinary_idle_epoch(state:&DesktopHostState)->Option<u64>{
    if !state.ordinary_idle_profile{return None;}
    let gate=state.desk_load.lock().ok()?;
    gate.ordinary_idle_epoch().or_else(||if state.ordinary_idle_dual{gate.mature_idle_epoch()}else{None})
}
#[cfg(feature = "desktop-tauri")]
fn actual_desk_profile(form:DeskForm,bytes:&[u8],isolated_mature_trial:bool,combined_q_profile:bool)->Option<DeskProfile>{
    use sha2::{Sha256,Digest};
    if form==DeskForm::Mature && !isolated_mature_trial{return None;}
    let sha=Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect::<String>();
    profile_for_digest(form,&sha,isolated_mature_trial,combined_q_profile)
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn ordinary_idle_tracks_only_committed_exact_q_generation(){
    let mut gate=DeskLoad::default();
    let g=gate.begin(DeskForm::Q).unwrap();assert_eq!(gate.ordinary_idle_epoch(),None);
    assert!(gate.claim_read(g,DeskForm::Q));assert!(gate.read(g,DeskForm::Q,Some(DeskProfile::QCombinedDualArm)));
    assert_eq!(gate.ordinary_idle_epoch(),None);assert!(gate.commit(g,DeskForm::Q));assert_eq!(gate.ordinary_idle_epoch(),Some(g));
    let h=gate.begin(DeskForm::Mature).unwrap();assert_eq!(gate.ordinary_idle_epoch(),None);
    assert!(!gate.commit(g,DeskForm::Q));assert!(gate.claim_read(h,DeskForm::Mature));assert!(gate.read(h,DeskForm::Mature,None));assert!(gate.commit(h,DeskForm::Mature));assert_eq!(gate.ordinary_idle_epoch(),None);
    let k=gate.begin(DeskForm::Q).unwrap();assert!(gate.claim_read(k,DeskForm::Q));assert!(gate.read(k,DeskForm::Q,Some(DeskProfile::QRepairedDualArm)));assert!(gate.commit(k,DeskForm::Q));assert_eq!(gate.ordinary_idle_epoch(),None);
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn mature_floor_chart_is_load_scoped_and_never_grants_a_desk(){
    use DeskForm::*;
    let mut s=DeskLoad::default();let g=s.begin(Mature).unwrap();
    assert!(!s.mature_chart_ready(g));assert!(s.claim_read(g,Mature));assert!(s.read(g,Mature,None));
    assert!(!s.mature_chart_ready(g));assert!(s.certify_mature_model_read(g));assert!(s.mature_chart_ready(g));
    assert!(!s.mature_chart_ready(g+1));assert!(s.commit(g,Mature));assert!(!s.mature_chart_ready(g));
    assert_eq!(s.committed(g),Some(None));
    let q=s.begin(Q).unwrap();assert!(s.claim_read(q,Q));assert!(s.read(q,Q,None));
    assert!(!s.certify_mature_model_read(q));assert!(!s.mature_chart_ready(q));assert!(!s.mature_chart_ready(g));
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn dual_idle_has_a_distinct_native_committed_epoch_and_never_a_desk_profile(){
    use DeskForm::*;
    let mut gate=DeskLoad::default();let g=gate.begin(Mature).unwrap();
    assert!(!gate.certify_mature_model_read(g));assert!(gate.claim_read(g,Mature));assert!(gate.read(g,Mature,None));
    assert_eq!(gate.mature_idle_epoch(),None);assert!(gate.certify_mature_model_read(g));assert_eq!(gate.mature_idle_epoch(),None);
    assert!(gate.commit(g,Mature));assert_eq!(gate.mature_idle_epoch(),Some(g));assert_eq!(gate.committed(g),Some(None));
    assert_eq!(gate.ordinary_idle_epoch(),None);
    let m=gate.begin(Mature).unwrap();assert_eq!(gate.mature_idle_epoch(),None);assert!(!gate.certify_mature_model_read(g));
    assert!(gate.claim_read(m,Mature));assert!(gate.read(m,Mature,None));assert!(gate.commit(m,Mature));assert_eq!(gate.mature_idle_epoch(),None);
    let q=gate.begin(Q).unwrap();assert!(!gate.commit(m,Mature));assert!(gate.claim_read(q,Q));assert!(gate.read(q,Q,Some(DeskProfile::QCombinedDualArm)));
    assert!(!gate.certify_mature_model_read(q));assert!(gate.commit(q,Q));assert_eq!(gate.ordinary_idle_epoch(),Some(q));assert_eq!(gate.mature_idle_epoch(),None);
    let trial=gate.begin(Mature).unwrap();assert!(gate.claim_read(trial,Mature));assert!(gate.read(trial,Mature,Some(DeskProfile::MatureSingleArm)));
    assert!(!gate.certify_mature_model_read(trial));assert!(gate.commit(trial,Mature));assert_eq!(gate.mature_idle_epoch(),None);
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn actual_desk_load_generation_and_digest_gate(){
    use DeskForm::*;use DeskProfile::*;
    const QH:&str="6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4";
    const MH:&str="95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe";
    for trial in [false,true]{
        assert_eq!(profile_for_digest(Q,QH,trial,false),Some(QRepairedDualArm));
        assert_eq!(profile_for_digest(Q,MH,trial,false),None);assert_eq!(profile_for_digest(Mature,QH,trial,false),None);
        assert_eq!(actual_desk_profile(Q,b"unmatched glb",trial,false),None);assert_eq!(actual_desk_profile(Mature,b"unmatched glb",trial,false),None);
    }
    assert_eq!(profile_for_digest(Mature,MH,false,false),None);
    assert_eq!(profile_for_digest(Mature,MH,true,false),Some(MatureSingleArm));
    for trial in [false,true]{for combined in [false,true]{
        assert_eq!(profile_for_digest(Mature,walking_profile::M_ROUNDED,trial,combined),None);
    }}
    const CH:&str="27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d";
    assert_eq!(profile_for_digest(Q,CH,false,false),None);
    assert_eq!(profile_for_digest(Q,CH,true,false),None);
    assert_eq!(profile_for_digest(Q,CH,false,true),Some(QCombinedDualArm));
    assert_eq!(profile_for_digest(Q,CH,true,true),None);
    for digest in [QH,MH,"unmatched"]{assert_eq!(profile_for_digest(Q,digest,false,true),None);}
    for digest in [CH,QH,MH]{assert_eq!(profile_for_digest(Mature,digest,false,true),None);}
    assert_eq!(actual_desk_profile(Q,b"unmatched glb",false,true),None);
    let mut s=DeskLoad::default();assert_eq!(s.begin(Q),Some(1));assert!(!s.read(1,Q,Some(QRepairedDualArm)));
    assert!(s.claim_read(1,Q));assert!(!s.claim_read(1,Q));assert!(s.read(1,Q,Some(QRepairedDualArm)));assert!(s.commit(1,Q));assert!(!s.commit(1,Q));
    // A recreated WebView (no previous JS epoch) gets a fresh native serial.
    assert_eq!(s.committed(1),Some(Some(QRepairedDualArm)));assert_eq!(s.begin(Q),Some(2));assert_eq!(s.committed(1),None);assert!(!s.claim_read(1,Q));assert!(!s.claim_read(2,Mature));assert!(s.claim_read(2,Q));assert!(!s.commit(1,Q));
    assert_eq!(s.begin(Mature),Some(3));assert!(!s.read(2,Q,Some(QRepairedDualArm)));assert!(!s.claim_read(2,Q));assert!(!s.commit(3,Mature));
    assert!(s.claim_read(3,Mature));assert!(s.read(3,Mature,None));assert!(!s.commit(3,Q));assert!(s.commit(3,Mature));assert_eq!(s.committed(3),Some(None));
    assert_eq!(s.begin(Mature),Some(4));assert!(s.claim_read(4,Mature));assert!(s.read(4,Mature,Some(MatureSingleArm)));assert!(s.commit(4,Mature));assert_eq!(s.committed(4),Some(Some(MatureSingleArm)));
    assert_eq!(s.begin(Q),Some(5));assert_eq!(s.committed(4),None);assert!(!s.claim_read(5,Mature));
    assert!(s.claim_read(5,Q));assert!(s.read(5,Q,Some(QCombinedDualArm)));assert!(!s.commit(5,Mature));assert!(s.commit(5,Q));assert_eq!(s.committed(5),Some(Some(QCombinedDualArm)));
    assert_eq!(s.begin(Q),Some(6));assert_eq!(s.committed(5),None);assert!(!s.read(5,Q,Some(QCombinedDualArm)));assert!(s.claim_read(6,Q));assert!(s.read(6,Q,None));assert!(s.commit(6,Q));assert_eq!(s.committed(6),Some(None));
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
    if let Some(profile)=state.walking_profile{
        if !walking_profile::verify_asset(profile,&form,&bytes){return Err("试用散步形态已变更。".into());}
    }
    if let Some((g,f))=load{
        let profile=actual_desk_profile(f,&bytes,state.mature_desk_trial,state.combined_q_desk_trial||state.combined_q_desk_package);
        let mut gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
        if !gate.read(g,f,profile){return Err("旧形态装载结果。".into());}
        // Ordinary paired models have already passed the byte check above. The isolated
        // floor observer can read only the same rounded M, without granting a desk or walk.
        if f==DeskForm::Mature{
            let floor=state.mature_floor_rest&&(state.walking_profile==Some(walking_profile::CONTACT_PHASE_ROUNDED)
                ||state.walking_profile.is_none()&&walking_profile::verify_asset(walking_profile::CONTACT_PHASE_ROUNDED,"mature",&bytes));
            if (floor||state.ordinary_idle_dual&&state.walking_profile.is_some())&&!gate.certify_mature_model_read(g){
                return Err("旧常规版形态绑定。".into());
            }
        }
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_mature_floor_rest_chart(window:Window,state:State<'_,DesktopHostState>,model_epoch:u64)->Result<tauri::ipc::Response,String>{
    if window.label()!="main"||window.app_handle().config().identifier!=PREVIEW_ID||!state.preview_air_ball||!state.mature_floor_rest{
        return Err("当前形态没有常规版地坐裁片。".into());
    }
    let gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
    if !gate.mature_chart_ready(model_epoch){return Err("地坐裁片与实际装载的常规版不匹配。".into());}
    let exe=std::env::current_exe().map_err(|_|"地坐裁片不可用。")?;
    let bytes=model_chart::mature_floor_rest(&exe).ok_or("地坐裁片不可用或已变更。")?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_q_rear_hair_chart(window:Window,state:State<'_,DesktopHostState>,model_epoch:u64)->Result<tauri::ipc::Response,String>{
    if window.label()!="main"||window.app_handle().config().identifier!=PREVIEW_ID||!state.preview_air_ball
        ||state.walking_profile.is_none()||!state.combined_q_desk_package||!state.reviewed_rear_hair
        ||rear_hair::classic(&std::env::args().skip(1).collect::<Vec<_>>()){
        return Err("当前窗口没有复核后发图权限。".into());
    }
    let gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
    // The actual avatar_asset bytes have already passed the exact ordinary Q gate in this generation.
    if gate.current!=Some((model_epoch,DeskForm::Q,LoadPhase::Ready(Some(DeskProfile::QCombinedDualArm)))){
        return Err("旧形态或未绑定原始Q图。".into());
    }
    let exe=std::env::current_exe().map_err(|_|"复核图不可用。")?;
    let bytes=rear_hair::read_chart(&exe).ok_or("复核图不可用或已改变。")?;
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
    // This opt-in is visual-only, confined to the audited isolated executable.
    result["figureFinish"] = if app.config().identifier == PREVIEW_ID && state.preview_air_ball && std::env::args().any(|a| a == "--figure-finish=skin-contact") { "skin-contact" } else { "painted" }.into();
    result["anatomicalTouchCheck"]=(state.preview_air_ball && verification::anatomical_touch_check()).into();
    result["anatomicalTouchLivePath"]=(state.preview_air_ball && verification::anatomical_touch_live_path()).into();
    result["anatomicalPassiveLivePath"]=(state.preview_air_ball && verification::anatomical_touch_live_path() && std::env::var("AQUA_ANATOMICAL_PASSIVE_PATH").ok().as_deref()==Some("1")).into();
    result["anatomicalPassiveDiagnostic"]=(state.preview_air_ball && verification::anatomical_touch_live_path() && std::env::var("AQUA_ANATOMICAL_PASSIVE_PATH").ok().as_deref()==Some("1") && std::env::var("AQUA_ANATOMICAL_PASSIVE_DIAGNOSTIC").ok().as_deref()==Some("1")).into();
    result["anatomicalPassiveBrowser"]=(state.preview_air_ball && verification::anatomical_passive_browser_path()).into();
    if state.mature_floor_rest{
        result["matureFloorRest"]=serde_json::json!({"enabled":true,"modelSha256":walking_profile::M_ROUNDED,"chartSha256":model_chart::FLOOR_REST_SHA});
    }
    if let Some(profile)=state.anatomical_rest_profile{result["anatomicalRestProfile"]=profile.into();}
    result["groundWalkCheck"]=walk_verification::status(&app.config().identifier,&state);
    if let Some(profile)=state.walking_profile{
        result["walkingProfile"]=profile.into();
        let classic=rear_hair::classic(&std::env::args().skip(1).collect::<Vec<_>>());
        if state.reviewed_rear_hair||classic{result["rearHairPaint"]=serde_json::json!({"available":state.reviewed_rear_hair,"enabled":state.reviewed_rear_hair&&!classic,"classic":classic,"chartSha256":rear_hair::CHART_SHA,"quietIdleTrial":state.rear_hair_quiet_idle_trial});}
    }
    if state.walking_profile.is_some()&&walk_verification::package_admitted(&app.config().identifier)&&walk_verification::desk_admitted(&app.config().identifier){
        let ctl=state.control.lock().map_err(|_|"Cannot read private owner control")?;
        result["walkOwnerControl"]=serde_json::json!({"generation":ctl.generation,"visible":ctl.visible,"allowed":ctl.allowed});
    }
    if state.ordinary_idle_profile{result["idleProfile"]=(if state.ordinary_idle_dual{
        if state.walking_profile==Some(walking_profile::CONTACT_PHASE_ROUNDED){idle_profile::ROUNDED_DUAL_PROFILE}else{idle_profile::DUAL_PROFILE}
    }else{idle_profile::PROFILE}).into();}
    if state.idle_package_observer{result["idlePackageObserver"]=true.into();}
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
        result["combinedQDeskLoad"]=match gate.current{
            Some((epoch,_,LoadPhase::Committed(profile)))=>serde_json::json!({"model_epoch":epoch,"profile":profile}),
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
