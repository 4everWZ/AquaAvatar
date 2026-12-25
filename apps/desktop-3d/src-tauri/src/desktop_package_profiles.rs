//! Package-level admission and selection of existing locally reviewed profiles.
//! The exact marker enables a profile, not a general model or desktop grant;
//! assets still verify the actual loaded model and its native generation.
use super::{COMBINED_Q_DESK_SHA, PREVIEW_ID, idle_profile, model_chart, packaged_models,
    rear_hair, walk_verification, walking_profile, verification};
use super::verification::{awake_sit_trial, combined_q_desk_trial_check, packaged_own_desk_check};
use crate::DesktopHostState;
use aqua_companion::desk_lease::DeskProfile;
#[cfg(test)]
use std::path::PathBuf;

pub(super) fn configure(host:&mut DesktopHostState,app_id:&str,idle_observer:bool)->Result<(),Box<dyn std::error::Error>>{
    host.idle_package_observer=idle_observer;
    host.preview_air_ball = app_id == PREVIEW_ID && packaged_models().is_some();
    if host.preview_air_ball{
        let args=std::env::args().skip(1).collect::<Vec<_>>();
        host.combined_q_desk_package=std::env::current_exe().ok().is_some_and(|exe|
            combined_q_packaged_marker(app_id,&exe,&args,!args.is_empty()&&(packaged_own_desk_check()||walk_verification::desk_admitted(app_id)||walk_verification::package_admitted(app_id)||idle_observer)));
        host.walking_profile=if host.combined_q_desk_package{std::env::current_exe().ok().and_then(|exe|walking_profile::admitted(&exe))}else{None};
        // Private physical witnesses must use the same verified rest rig as ordinary use.
        // Reading the signed pair does not grant walking, a desk or the idle scheduler.
        let floor_witness=awake_sit_trial()&&std::env::var("AQUA_VERIFY_FLOOR_SIT").as_deref()==Ok("1");
        let hand_observer=verification::packaged_air_ball_check()&&args.iter().any(|a|a=="--with-own-hand-journey");
        if verification::anatomical_touch_live_path()||verification::held_drag_response_check()||hand_observer||floor_witness{
            host.anatomical_rest_profile=std::env::current_exe().ok().and_then(|exe|{
                (exe.file_name().is_some_and(|n|n.eq_ignore_ascii_case("Aqua.exe"))&&combined_q_marker_in_package(&exe))
                    .then(||walking_profile::admitted(&exe)).flatten()
            });
        }
        if verification::anatomical_cheek_path()&&!walking_profile::rounded_family(host.anatomical_rest_profile){
            return Err("Private cheek witness requires the exact reviewed rounded Mature/package pair.".into());
        }
        // Optional garment calibration, not a desk or walking grant. The existing floor witness
        // can read the same reviewed package. Every actual model load is checked again below.
        if walking_profile::rounded_family(host.walking_profile)||floor_witness{
            host.mature_floor_rest=std::env::current_exe().ok().is_some_and(|exe|{
                let pair=host.walking_profile.or_else(||if floor_witness{host.anatomical_rest_profile}else{None});
                walking_profile::rounded_family(pair)&&model_chart::mature_floor_rest(&exe).is_some()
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
        host.ordinary_idle_dual=matches!(idle,Some(idle_profile::DUAL_PROFILE|idle_profile::ROUNDED_DUAL_PROFILE|idle_profile::HEEL_DUAL_PROFILE));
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
    Ok(())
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
    let mut finishing_observer=observer.clone();finishing_observer.push(finish.clone());
    assert!(combined_q_package_request(PREVIEW_ID,exe,&finishing_observer,true));assert!(!combined_q_package_request(PREVIEW_ID,exe,&finishing_observer,false));
    finishing_observer.push("--full-rate".into());assert!(combined_q_package_request(PREVIEW_ID,exe,&finishing_observer,true));
    finishing_observer.push(finish.clone());assert!(!combined_q_package_request(PREVIEW_ID,exe,&finishing_observer,true));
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
