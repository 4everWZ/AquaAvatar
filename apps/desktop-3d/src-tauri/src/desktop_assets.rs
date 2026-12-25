//! Actual asset resolution, authenticated model-load epochs and form commit.
//! Package profile admission is separate; it never substitutes for byte or
//! generation validation here. The desktop adapter owns the Tauri commands.
use std::path::PathBuf;
use super::verification::verification_asset;
#[cfg(feature = "desktop-tauri")]
use super::{COMBINED_Q_DESK_SHA, PREVIEW_ID, model_chart, rear_hair, walking_profile};
#[cfg(feature = "desktop-tauri")]
use super::verification::{air_ball_check, gesture_support_check, leaf_hold_check,
    preview_surface_asset, surface_preview_requested, verifying};
#[cfg(feature = "desktop-tauri")]
use crate::DesktopHostState;
#[cfg(feature = "desktop-tauri")]
use std::sync::atomic::Ordering;
#[cfg(feature = "desktop-tauri")]
use tauri::{Emitter, Manager, State, Window};

pub(super) fn model_path(form: &str) -> Result<PathBuf, String> {
    let file = match form {
        "chibi" => "chibi_v1/aqua_chibi_v1.glb",
        "mature" => "mature_v1/aqua_mature_v1.glb",
        _ => return Err("不支持此形态。".into()),
    };
    Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../.local/models")
        .join(file))
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn local_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../.local")
}

// A packaged copy is self-contained. It must never borrow credentials or
// weights from a checkout when some of its local files are missing.
#[cfg(feature = "desktop-tauri")]
pub(super) fn packaged_models() -> Option<PathBuf> {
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
pub(super) fn navigation_weights(state:State<'_,DesktopHostState>) -> Result<serde_json::Value, String> {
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
pub(crate) struct DeskLoad{current:Option<(u64,DeskForm,LoadPhase)>,mature_model_read:Option<u64>}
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
    // These projections intentionally do not expose Reserved/Reading/Ready.
    pub(super) fn committed_binding(&self)->Option<(u64,Option<DeskProfile>)>{
        match self.current{Some((epoch,_,LoadPhase::Committed(profile)))=>Some((epoch,profile)),_=>None}
    }
    pub(super) fn committed_form(&self,form:&str)->bool{
        matches!(self.current,Some((_,bound,LoadPhase::Committed(_))) if Some(bound)==DeskForm::parse(form))
    }
    pub(super) fn committed(&self,g:u64)->Option<Option<DeskProfile>>{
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
pub(crate) fn ordinary_idle_epoch(state:&DesktopHostState)->Option<u64>{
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
        assert_eq!(profile_for_digest(Mature,walking_profile::M_HEEL,trial,combined),None);
    }}
    const CH:&str="27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d";
    assert_eq!(profile_for_digest(Q,CH,false,false),None);
    assert_eq!(profile_for_digest(Q,CH,true,false),None);
    assert_eq!(profile_for_digest(Q,CH,false,true),Some(QCombinedDualArm));
    assert_eq!(profile_for_digest(Q,CH,true,true),None);
    for digest in [QH,MH,"unmatched"]{assert_eq!(profile_for_digest(Q,digest,false,true),None);}
    for digest in [CH,QH,MH]{assert_eq!(profile_for_digest(Mature,digest,false,true),None);}
    assert_eq!(actual_desk_profile(Q,b"unmatched glb",false,true),None);
    let mut s=DeskLoad::default();assert_eq!(s.begin(Q),Some(1));assert!(!s.read(1,Q,Some(QRepairedDualArm)));assert_eq!(s.committed_binding(),None);assert!(!s.committed_form("chibi"));
    assert!(s.claim_read(1,Q));assert!(!s.claim_read(1,Q));assert!(s.read(1,Q,Some(QRepairedDualArm)));assert_eq!(s.committed_binding(),None);assert!(!s.committed_form("chibi"));assert!(s.commit(1,Q));assert!(!s.commit(1,Q));assert_eq!(s.committed_binding(),Some((1,Some(QRepairedDualArm))));assert!(s.committed_form("chibi"));assert!(!s.committed_form("mature"));assert!(!s.committed_form("../private"));
    // A recreated WebView (no previous JS epoch) gets a fresh native serial.
    assert_eq!(s.committed(1),Some(Some(QRepairedDualArm)));assert_eq!(s.begin(Q),Some(2));assert_eq!(s.committed(1),None);assert_eq!(s.committed_binding(),None);assert!(!s.committed_form("chibi"));assert!(!s.claim_read(1,Q));assert!(!s.claim_read(2,Mature));assert!(s.claim_read(2,Q));assert!(!s.commit(1,Q));
    assert_eq!(s.begin(Mature),Some(3));assert!(!s.read(2,Q,Some(QRepairedDualArm)));assert!(!s.claim_read(2,Q));assert!(!s.commit(3,Mature));
    assert!(s.claim_read(3,Mature));assert!(s.read(3,Mature,None));assert!(!s.commit(3,Q));assert!(s.commit(3,Mature));assert_eq!(s.committed(3),Some(None));
    assert_eq!(s.begin(Mature),Some(4));assert!(s.claim_read(4,Mature));assert!(s.read(4,Mature,Some(MatureSingleArm)));assert!(s.commit(4,Mature));assert_eq!(s.committed(4),Some(Some(MatureSingleArm)));
    assert_eq!(s.begin(Q),Some(5));assert_eq!(s.committed(4),None);assert!(!s.claim_read(5,Mature));
    assert!(s.claim_read(5,Q));assert!(s.read(5,Q,Some(QCombinedDualArm)));assert!(!s.commit(5,Mature));assert!(s.commit(5,Q));assert_eq!(s.committed(5),Some(Some(QCombinedDualArm)));
    assert_eq!(s.begin(Q),Some(6));assert_eq!(s.committed(5),None);assert!(!s.read(5,Q,Some(QCombinedDualArm)));assert!(s.claim_read(6,Q));assert!(s.read(6,Q,None));assert!(s.commit(6,Q));assert_eq!(s.committed(6),Some(None));
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn avatar_begin_load(window:Window,state:State<'_,DesktopHostState>,form:String)->Result<u64,String>{
    if !state.preview_air_ball||window.label()!="main"{return Err("当前窗口没有试用形态装载权限。".into());}
    let f=DeskForm::parse(&form).ok_or("不支持此形态。")?;
    let mut gate=state.desk_load.lock().map_err(|_|"无法读取形态装载状态。")?;
    let g=gate.begin(f).ok_or("形态代际已耗尽。")?;
    state.chat.desktop_desk_invalidate_load(1)?;Ok(g)
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn avatar_asset(window:Window,state:State<'_,DesktopHostState>,form: String,model_epoch:Option<u64>) -> Result<tauri::ipc::Response, String> {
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
            let pair=state.walking_profile.or(state.anatomical_rest_profile);
            let floor=state.mature_floor_rest&&walking_profile::rounded_family(pair)
                &&pair.is_some_and(|p|state.walking_profile.is_some()||walking_profile::verify_asset(p,"mature",&bytes));
            if (floor||state.ordinary_idle_dual&&state.walking_profile.is_some())&&!gate.certify_mature_model_read(g){
                return Err("旧常规版形态绑定。".into());
            }
        }
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn avatar_mature_floor_rest_chart(window:Window,state:State<'_,DesktopHostState>,model_epoch:u64)->Result<tauri::ipc::Response,String>{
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
pub(super) fn avatar_q_rear_hair_chart(window:Window,state:State<'_,DesktopHostState>,model_epoch:u64)->Result<tauri::ipc::Response,String>{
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
pub(super) fn avatar_form(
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
    crate::bubble_edge::host::revoke(&state);
    crate::readback::revoke(&app,&state);
    state.decision_epoch.fetch_add(1, Ordering::AcqRel);
    state.chat.set_form(1, &form);
    let _=app.emit_to("bubble","aqua:voice-stop",());
    state
        .chat
        .world_context(1)
        .map(|(world, _)| world.life)
        .ok_or_else(|| "形态切换未确认。".into())
}

#[cfg(test)]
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
