//! One of two mirrored fixed native floor routes per isolated run. Never enumerate windows or write user data.
use super::*;
use std::{fs, io::Write, path::{Path, PathBuf}};
use tauri::{AppHandle, Manager, State, Window};
use aqua_companion::autonomy::MotionRecord;

const START: [f64; 2] = [0.4, 1.0];
const TARGET: [f64; 2] = [0.6, 1.0];
const SEED: u64 = 0;
const MAX_FRAMES: usize = 300;
const MAX_PNG: usize = 2 * 1024 * 1024;
const MAX_REPORT: usize = 8 * 1024 * 1024;
const DIR: &str = "walk-check";
const REPORT: &str = "walk-report.json";

// Only admitted private RAF runs enable this. Normal production window writes
// do not query a timer/desktop or allocate a trace.
static RAF_TRACE: std::sync::atomic::AtomicBool=std::sync::atomic::AtomicBool::new(false);
static PLACEMENTS: std::sync::Mutex<Vec<serde_json::Value>>=std::sync::Mutex::new(Vec::new());
fn qpc()->Option<i64>{
    use windows_sys::Win32::System::Performance::QueryPerformanceCounter;
    let mut n=0;if unsafe{QueryPerformanceCounter(&mut n)}!=0{Some(n)}else{None}
}
fn native_clock(composition:bool)->serde_json::Value{
    use windows_sys::Win32::{System::Performance::QueryPerformanceFrequency,Graphics::Dwm::{DwmGetCompositionTimingInfo,DWM_TIMING_INFO}};
    let mut frequency=0;let frequency=if unsafe{QueryPerformanceFrequency(&mut frequency)}!=0{Some(frequency)}else{None};
    let mut d=serde_json::Value::Null;
    if composition{
        let mut t=DWM_TIMING_INFO::default();t.cbSize=std::mem::size_of::<DWM_TIMING_INFO>() as u32;
        // Windows 8.1+ requires NULL; this is a compositor-wide clock, NOT a
        // per-HWND or WebView present identity. Never force a DwmFlush.
        let hr=unsafe{DwmGetCompositionTimingInfo(std::ptr::null_mut(),&mut t)};
        if hr>=0{
            // Packed Win32 structure: copy values before serializing.
            let (vblank,refresh_period,displayed,display_qpc,submitted,missed)=(t.qpcVBlank,t.qpcRefreshPeriod,t.cFramesDisplayed,t.qpcFrameDisplayed,t.cFrameSubmitted,t.cFramesMissed);
            d=serde_json::json!({"scope":"global compositor, not this surface","vblankQpc":vblank,"refreshPeriodQpc":refresh_period,"framesDisplayed":displayed,"frameDisplayedQpc":display_qpc,"framesSubmitted":submitted,"framesMissed":missed});
        }else{d=serde_json::json!({"scope":"global compositor","unavailableHresult":hr});}
    }
    serde_json::json!({"qpc":qpc(),"frequency":frequency,"dwm":d})
}
pub(super) fn placement_begin(target:Option<[f64;2]>)->Option<i64>{
    (target.is_some()&&RAF_TRACE.load(std::sync::atomic::Ordering::Relaxed)).then(qpc).flatten()
}
pub(super) fn placement_end(window:&Window,state:&DesktopHostState,target:Option<[f64;2]>,begin:Option<i64>,result:&Result<[f64;2],String>){
    let Some(begin)=begin else{return};
    let end=qpc();
    let Some((cfg,_))=admitted(&window.app_handle().config().identifier,state)else{return};
    if cfg.raf.is_none()||window.label()!="main"{return;}
    let measurement=sample(window,state,cfg).ok();
    if let Ok(mut rows)=PLACEMENTS.lock(){if rows.len()<2048{
        let seq=rows.len();
        rows.push(serde_json::json!({"seq":seq,"target":target,"requestedQpc":begin,"returnedQpc":end,"actual":result.as_ref().ok(),"error":result.as_ref().err(),"sample":measurement}));
    }}
}


#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct WalkConfig {
    form: &'static str,
    mode: &'static str,
    finish: bool,
    skin_only: bool,
    mirrored: bool,
    desk: bool,
    classic: bool,
    soft_hem: bool,
    raf: Option<&'static str>,
}

impl WalkConfig {
    fn start(self)->[f64;2]{if self.mirrored{TARGET}else{START}}
    fn target(self)->[f64;2]{if self.mirrored{START}else{TARGET}}
    fn seed(self)->u64{if self.mirrored{1}else{SEED}}
    fn figure_finish(self)->&'static str{if self.skin_only{"skin-only"}else if self.finish{"skin-contact"}else{"painted"}}
    fn shoe_materials(self)->bool{self.form=="mature"&&self.mode=="package"&&self.raf.is_some()&&std::env::var("AQUA_VERIFY_SHOE_MATERIAL").as_deref()==Ok("1")}
    fn json(self) -> serde_json::Value {
        serde_json::json!({"form":self.form,"mode":self.mode,"figureFinish":self.figure_finish(),"start":self.start(),"target":self.target(),"seed":self.seed(),"deskHandoff":self.desk,"classicPaint":self.classic,"softHem":self.soft_hem,"rafMode":self.raf,"shoeMaterials":self.shoe_materials(),"soleRocker":self.mode=="package"&&self.raf==Some("legacy")&&std::env::var("AQUA_VERIFY_SOLE_ROCKER").as_deref()==Ok("1")})
    }
}

fn config(args: &[String]) -> Option<WalkConfig> {
    let mut form = None;
    let mut mode = None;
    let mut control = false;
    let mut finish = false;
    let mut skin_only = false;
    let mut mirrored = false;
    let mut desk = false;
    let mut classic = false;
    let mut soft_hem = false;
    let mut raf = None;
    let mut required = [false; 3];
    for arg in args {
        match arg.as_str() {
            "--verify-actions" | "--require-isolated-preview" | "--with-ground-walk-check" => {
                let i = match arg.as_str() {
                    "--verify-actions" => 0, "--require-isolated-preview" => 1, _ => 2
                };
                if required[i] { return None; }
                required[i] = true;
            }
            "--with-walk-form=chibi" | "--with-walk-form=mature" if form.is_none() => {
                form = Some(if arg.ends_with("=chibi") {"chibi"} else {"mature"});
            }
            "--with-walk-mode=baseline" | "--with-walk-mode=scale" | "--with-walk-mode=body" | "--with-walk-mode=support" | "--with-walk-mode=footfall" | "--with-walk-mode=qslow" | "--with-walk-mode=qstride" | "--with-walk-mode=package" if mode.is_none() => {
                mode = Some(match arg.as_str(){
                    "--with-walk-mode=baseline"=>"baseline", "--with-walk-mode=scale"=>"scale",
                    "--with-walk-mode=body"=>"body", "--with-walk-mode=support"=>"support",
                    "--with-walk-mode=footfall"=>"footfall", "--with-walk-mode=qslow"=>"qslow",
                    "--with-walk-mode=qstride"=>"qstride", "--with-walk-mode=package"=>"package", _=>unreachable!(),
                });
            }
            "--with-walk-desk-handoff" if !desk => desk = true,
            "--with-walk-mirror" if !mirrored => mirrored = true,
            "--figure-finish=skin-contact" if !finish&&!skin_only => finish = true,
            "--figure-finish=skin-only" if !skin_only&&!finish => skin_only = true,
            "--classic-paint" if !classic => classic = true,
            "--with-walk-soft-hem" if !soft_hem => soft_hem = true,
            "--with-walk-control" if !control => control = true,
            "--with-walk-raf=legacy" | "--with-walk-raf=commit" if raf.is_none() => {
                raf=Some(if arg.ends_with("=legacy"){"legacy"}else{"commit"});
            }
            _ => return None,
        }
    }
    let (form, mode) = (form?, mode?);
    (required.into_iter().all(|x|x) && (mode!="footfall" || form=="mature")
        && (!matches!(mode,"qslow"|"qstride") || form=="chibi")
        && (!desk || form=="chibi" && matches!(mode,"support"|"package") && !finish && !mirrored)
        && (!skin_only||form=="mature"&&mode=="package"&&!classic&&!desk)&& (!classic||mode=="package"&&!finish)&& control==(mode=="baseline")
        && (raf.is_none()||mode=="package"&&!finish&&!skin_only&&!desk&&!classic)
        && (!soft_hem || form=="chibi"&&mode=="package"&&!finish&&!skin_only&&!desk&&!classic&&raf!=Some("legacy"))).then_some(WalkConfig{form,mode,finish,skin_only,mirrored,desk,classic,soft_hem,raf})
}

pub(super) fn desk_args(args:&[String])->bool{config(args).is_some_and(|c|c.desk)}
pub(super) fn package_args(args:&[String])->bool{config(args).is_some_and(|c|c.mode=="package")}
pub(super) fn package_admitted(identifier:&str)->bool{admission(identifier).is_some_and(|(c,_)|c.mode=="package")}
pub(super) fn desk_admitted(identifier:&str)->bool{admission(identifier).is_some_and(|(c,_)|c.desk)}

pub(super) fn requested() -> bool {
    std::env::args().skip(1).any(|a| a.starts_with("--with-ground-walk-check") || a.starts_with("--with-walk-"))
}

fn admission(identifier: &str) -> Option<(WalkConfig, PathBuf)> {
    if identifier != PREVIEW_ID { return None; }
    let cfg = config(&std::env::args().skip(1).collect::<Vec<_>>())?;
    let models = packaged_models()?;
    if !["chibi.glb", "mature.glb", "navigation-policy.json"].into_iter().all(|f| models.join(f).is_file())
        || !crate::bubble_edge::host::on_named_non_input_scratch_desktop() { return None; }
    Some((cfg, verification::scratch_review_profile()?))
}

// Create a new, named output directory. Existing data, symlinks, or a second
// attempt in this same profile are never overwritten or reused.
pub(super) fn prepare(identifier: &str) -> Result<(), String> {
    let (cfg, profile) = admission(identifier).ok_or("仅独立非输入试用桌面散步验收。")?;
    fs::create_dir(profile.join(DIR)).map_err(|e| format!("新散步记录目录不可用：{e}"))?;
    if cfg.raf.is_some(){RAF_TRACE.store(true,std::sync::atomic::Ordering::Relaxed);}
    Ok(())
}

fn admitted(identifier: &str, state: &DesktopHostState) -> Option<(WalkConfig, PathBuf)> {
    if !state.preview_air_ball { return None; }
    let (cfg, profile) = admission(identifier)?;
    let expected = profile.join(DIR);
    let real = expected.canonicalize().ok()?;
    if real != expected || !fs::symlink_metadata(&expected).ok()?.file_type().is_dir() { return None; }
    Some((cfg, real))
}

pub(super) fn status(identifier: &str, state: &DesktopHostState) -> serde_json::Value {
    admitted(identifier, state).map_or(serde_json::Value::Null, |(cfg,_)|cfg.json())
}

fn main_gate(window: &Window, state: &DesktopHostState) -> Result<(WalkConfig, PathBuf), String> {
    if window.label() != "main" { return Err("仅主窗能采集散步验收。".into()); }
    admitted(&window.app_handle().config().identifier, state).ok_or("散步验收未授权。".into())
}

fn form_committed(state: &DesktopHostState, cfg: WalkConfig) -> bool {
    state.desk_load.lock().is_ok_and(|load| load.committed_form(cfg.form))
}

fn near(a: [f64;2], b: [f64;2], eps: f64) -> bool {
    a.into_iter().zip(b).all(|(x,y)|x.is_finite() && y.is_finite() && (x-y).abs()<=eps)
}

// A fixed salt, not a fixed outcome: verify the exact ordinary action's owned
// shape, quiet state, real physical floor point and absence of prior movement.
// The caller still submits the normal observed context through Chat/Life.
pub(super) fn seed(window: &Window, state: &DesktopHostState, point: [f64;2]) -> Result<u64, String> {
    let (cfg, _) = main_gate(window, state)?;
    let (world, _) = state.chat.world_context(1).ok_or("散步验收缺少生活状态。")?;
    if !form_committed(state,cfg) || world.autonomy_mode != "quiet" || world.life.motion.is_some()
        || !world.life.recent_motion.is_empty() || world.life.posture != "idle" || !near(point,cfg.start(),0.001)
        || point[1] != 1.0 { return Err("散步验收尚未从同一真实地面位置安静出发。".into()); }
    Ok(cfg.seed())
}

#[tauri::command]
pub fn desktop_walk_begin(window: Window,state: State<'_,DesktopHostState>) -> Result<serde_json::Value,String> {
    let (cfg,_) = main_gate(&window,&state)?;
    Ok(cfg.json())
}

#[derive(serde::Serialize)]
struct Sample {
    client: [i32;4],
    rect: [i32;4],
    work: [i64;4],
    location: [f64;2],
    dpi: u32,
    visible: bool,
    #[serde(skip_serializing_if="Option::is_none")]
    clock: Option<serde_json::Value>,
}

fn sample(window: &Window, state: &DesktopHostState, cfg: WalkConfig) -> Result<Sample,String> {
    use windows_sys::Win32::{
        Foundation::{HWND,POINT,RECT},
        Graphics::Gdi::ClientToScreen,
        UI::{HiDpi::GetDpiForWindow,WindowsAndMessaging::{GetWindowThreadProcessId,GetWindowRect,GetClientRect,IsIconic,IsWindowVisible}},
    };
    if !form_committed(state,cfg) { return Err("散步验收形态尚未真实提交。".into()); }
    let hwnd = window.hwnd().map_err(|e|e.to_string())?.0 as HWND;
    let mut owner = 0;
    let (mut outer,mut inner)=(RECT::default(),RECT::default());
    let mut origin=POINT::default();
    let dpi=unsafe {
        if GetWindowThreadProcessId(hwnd,&mut owner)==0 || owner!=std::process::id()
            || IsWindowVisible(hwnd)==0 || IsIconic(hwnd)!=0 || GetWindowRect(hwnd,&mut outer)==0
            || GetClientRect(hwnd,&mut inner)==0 || ClientToScreen(hwnd,&mut origin)==0 {
            return Err("散步验收自有可见窗口不可用。".into());
        }
        GetDpiForWindow(hwnd)
    };
    let rect=[outer.left,outer.top,outer.right,outer.bottom];
    let client=[origin.x,origin.y,inner.right-inner.left,inner.bottom-inner.top];
    let (work,size,pos)=play_workspace(window)?;
    if dpi==0 || client[2]<=0 || client[3]<=0 || pos!=[rect[0],rect[1]]
        || i64::from(rect[2])-i64::from(rect[0])!=i64::from(size[0])
        || i64::from(rect[3])-i64::from(rect[1])!=i64::from(size[1])
        || work.size[0]<=size[0] || work.size[1]<=size[1] {
        return Err("散步验收物理工作区/窗口读回不一致。".into());
    }
    let (_,location)=placement(work.origin,work.size,size,pos,None)?;
    let x=i64::from(work.origin[0]);let y=i64::from(work.origin[1]);
    Ok(Sample{client,rect,work:[x,y,x+i64::from(work.size[0]),y+i64::from(work.size[1])],location,dpi,visible:true,clock:cfg.raf.map(|_|native_clock(true))})
}

#[tauri::command]
pub fn desktop_walk_sample(window:Window,state:State<'_,DesktopHostState>)->Result<serde_json::Value,String>{
    let (cfg,_) = main_gate(&window,&state)?;
    let actual=sample(&window,&state,cfg)?;
    serde_json::to_value(actual).map_err(|e|e.to_string())
}

// All output happens after exactly one genuine arrival, with the native
// window still there. A caller-supplied path, arbitrary index or overwrite
// is never accepted.
fn arrived(window: &Window,state:&DesktopHostState,cfg:WalkConfig)->Result<MotionRecord,String>{
    let actual=sample(window,state,cfg)?;
    let (world,_)=state.chat.world_context(1).ok_or("散步生活状态不可用。")?;
    let life=world.life;
    let receipt=life.recent_motion.last().ok_or("散步尚无回执。")?;
    if life.motion.is_some() || life.recent_motion.len()!=1 || receipt.outcome!=MotionOutcome::Arrived
        || !near(receipt.point,actual.location,0.002)||!near(receipt.target,cfg.target(),0.001)||!near(actual.location,cfg.target(),0.002){
        return Err("散步尚未得到同一真实终点的单次回执。".into());
    }
    Ok(receipt.clone())
}

fn frame_name(index:usize)->Option<String>{
    (index<MAX_FRAMES).then(||format!("walk-frame-{index:03}.png"))
}

fn png_ok(png:&[u8])->bool{
    if png.len()<33 || png.len()>MAX_PNG || &png[..8]!=b"\x89PNG\r\n\x1a\n" || &png[8..16]!=b"\0\0\0\rIHDR" {return false;}
    let w=u32::from_be_bytes(png[16..20].try_into().unwrap());
    let h=u32::from_be_bytes(png[20..24].try_into().unwrap());
    (1..=1024).contains(&w)&&(1..=1024).contains(&h)
}

fn write_new(dir:&Path,name:&str,bytes:&[u8])->Result<(),String>{
    let mut file=fs::OpenOptions::new().write(true).create_new(true).open(dir.join(name)).map_err(|e|e.to_string())?;
    file.write_all(bytes).map_err(|e|e.to_string())
}

#[tauri::command]
pub fn desktop_walk_frame(window:Window,state:State<'_,DesktopHostState>,index:usize,png:Vec<u8>)->Result<(),String>{
    let (cfg,dir)=main_gate(&window,&state)?;
    let name=frame_name(index).ok_or("散步验收帧号超限。")?;
    if !png_ok(&png){return Err("散步验收PNG超限或无效。".into());}
    arrived(&window,&state,cfg)?;
    write_new(&dir,&name,&png)
}

// JavaScript and Rust may round one final normalized coordinate one ULP
// differently (.6-.2, e.g.). This is far below a physical pixel. The actual
// owned HWND, single native record, outcome and timestamp remain required.
fn same_walk_record(a:&MotionRecord,b:&MotionRecord)->bool{
    a.outcome==b.outcome && a.at==b.at && near(a.point,b.point,1e-12) && near(a.target,b.target,1e-12)
}

fn report_cfg_ok(cfg:WalkConfig,report:&serde_json::Value)->bool{
    let actual=&report["cfg"];
    report.is_object()&&report["schema"]=="private-native-walk-v1"&&actual["form"]==cfg.form
        &&actual["mode"]==cfg.mode&&actual["figureFinish"]==cfg.figure_finish()&&actual["seed"].as_u64()==Some(cfg.seed())&&actual["deskHandoff"].as_bool()==Some(cfg.desk)&&actual["classicPaint"].as_bool()==Some(cfg.classic)&&actual["softHem"].as_bool()==Some(cfg.soft_hem)
        && actual["rafMode"].as_str()==cfg.raf
        && actual["shoeMaterials"].as_bool().unwrap_or(false)==cfg.shoe_materials()
        &&serde_json::from_value::<[f64;2]>(actual["start"].clone()).is_ok_and(|p|near(p,cfg.start(),1e-12))
        &&serde_json::from_value::<[f64;2]>(actual["target"].clone()).is_ok_and(|p|near(p,cfg.target(),1e-12))
}

fn shoe_report_ok(report:&serde_json::Value,frames:&[serde_json::Value])->bool{
    let witness=&report["shoeMaterialRegistration"];
    let Some(sha)=witness["sourceSha256"].as_str()else{return false};
    let Some(epoch)=witness["modelEpoch"].as_u64()else{return false};
    if witness["schema"]!="mature-full-shoe-material-v1"||sha.len()!=64||!sha.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase())||epoch==0||
       witness["indexedSourceCount"].as_u64()!=Some(1118)||witness["node"].as_u64()!=Some(255)||witness["mesh"].as_u64()!=Some(15)||witness["primitive"].as_u64()!=Some(4){return false}
    if let Some(actual)=report["rearHair"]["initial"]["sourceSha256"].as_str(){if actual!=sha||report["rearHair"]["initial"]["modelEpoch"].as_u64()!=Some(epoch){return false}}
    let mut prior=0;
    !frames.is_empty()&&frames.iter().all(|f|{
        let m=&f["shoeMaterial"];
        let Some(id)=m["surfaceDraw"].as_u64()else{return false};
        let ok=id>prior&&m["sourceDraw"].as_u64().is_some_and(|n|n>0)&&m["sourceDraw"]==f["sourceDraw"]&&
            m["meshEpoch"].as_u64().is_some_and(|n|n>0)&&m["meshEpoch"]==f["meshEpoch"]&&m["ordinaryId"].as_u64().is_some_and(|n|n>0)&&m["ordinaryId"]==f["ordinaryId"]&&
            m["raster"].as_array().is_some_and(|a|a.len()==2&&a.iter().all(|n|n.as_u64().is_some_and(|v|v>0)))&&m["raster"]==f["sourceCanvas"]&&
            m["sourceSha256"].as_str()==Some(sha)&&m["modelEpoch"].as_u64()==Some(epoch)&&m["rows"].as_array().is_some_and(|a|!a.is_empty()&&a.len()<=1118);
        prior=id;ok
    })
}
#[tauri::command]
pub fn desktop_walk_report(window:Window,state:State<'_,DesktopHostState>,mut report:serde_json::Value)->Result<(),String>{
    let (cfg,dir)=main_gate(&window,&state)?;
    let actual=arrived(&window,&state,cfg)?;
    if !report_cfg_ok(cfg,&report){return Err("散步记录未使用本次真实方向和步态预设。".into());}
    let captured=serde_json::from_value::<MotionRecord>(report["actualReceipt"].clone()).map_err(|_|"缺失实际行走回执。")?;
    if !same_walk_record(&captured,&actual){return Err("保存的回执与这一次真实到达不符。".into());}
    let frames=report["frames"].as_array().filter(|f|!f.is_empty()&&f.len()<=MAX_FRAMES).ok_or("散步记录帧数无效。")?;
    for index in 0..frames.len(){
        let path=dir.join(frame_name(index).unwrap());
        if !fs::symlink_metadata(path).is_ok_and(|m|m.file_type().is_file()&&m.len()>=33&&m.len()<=MAX_PNG as u64){
            return Err("散步记录缺少实际采集帧。".into());
        }
    }
    if cfg.shoe_materials()&&!shoe_report_ok(&report,frames){
        return Err("散步鞋面真实材料见证缺失或错帧。".into());
    }
    if cfg.raf.is_some(){
        if report["ordinaryRaf"]["mode"].as_str()!=cfg.raf||
            !report["ordinaryRaf"]["trace"].is_array(){return Err("缺少真实普通RAF时序。".into());}
        let records=PLACEMENTS.lock().map_err(|_|"散步位置时序不可读取。")?;
        if records.is_empty()||records.len()>=2048{return Err("普通路线实际位置记录缺失或超限。".into());}
        report["nativePlacementWitnesses"]=serde_json::Value::Array(records.clone());
    }
    let bytes=serde_json::to_vec(&report).map_err(|e|e.to_string())?;
    if bytes.len()>MAX_REPORT {return Err("散步记录超限。".into());}
    write_new(&dir,REPORT,&bytes)
}

pub(super) fn complete(app:&AppHandle,window:&Window,state:&DesktopHostState,passed:bool,stage:&str){
    let ok=passed&&main_gate(window,state).is_ok_and(|(cfg,dir)|
        arrived(window,state,cfg).is_ok()&&fs::symlink_metadata(dir.join(REPORT)).is_ok_and(|m|m.file_type().is_file()&&m.len()>0&&m.len()<=MAX_REPORT as u64));
    println!("desktop verification {ok} packaged ground walk: {}",stage.chars().take(2048).collect::<String>());
    app.exit(if ok{0}else{1});
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn actual_shoe_report_requires_source_and_same_native_sample(){
        let sha="a".repeat(64);
        let registration=serde_json::json!({"schema":"mature-full-shoe-material-v1","sourceSha256":sha,"modelEpoch":2,"indexedSourceCount":1118,"node":255,"mesh":15,"primitive":4});
        let source=serde_json::json!({"shoeMaterialRegistration":registration,"rearHair":{"initial":{"sourceSha256":sha,"modelEpoch":2}}});
        let f=serde_json::json!({"sourceDraw":7,"meshEpoch":1,"ordinaryId":19,"sourceCanvas":[960,780],"shoeMaterial":{"sourceSha256":sha,"modelEpoch":2,"sourceDraw":7,"surfaceDraw":41,"meshEpoch":1,"ordinaryId":19,"raster":[960,780],"rows":[[1,0,0,0]]}});
        assert!(shoe_report_ok(&source,&[f.clone()]));
        let mut wrong=f.clone();wrong["shoeMaterial"]["ordinaryId"]=20.into();
        assert!(!shoe_report_ok(&source,&[wrong]));
        assert!(!shoe_report_ok(&source,&[f.clone(),f.clone()]));
        let mut no_source=source.clone();no_source["shoeMaterialRegistration"]["sourceSha256"]=serde_json::Value::Null;
        assert!(!shoe_report_ok(&no_source,&[f.clone()]));
    }
    fn flags(form:&str,mode:&str)->Vec<String>{
        let mut args=vec!["--verify-actions".into(),"--require-isolated-preview".into(),"--with-ground-walk-check".into(),format!("--with-walk-form={form}"),format!("--with-walk-mode={mode}")];
        if mode=="baseline"{args.push("--with-walk-control".into());}args
    }
    #[test]
    fn fixed_walk_admission_rejects_mixed_partial_and_unknown_flags(){
        for form in ["chibi","mature"]{for mode in ["baseline","scale","body","support","package"]{
            let args=flags(form,mode);let cfg=config(&args).unwrap();assert_eq!((cfg.form,cfg.mode),(form,mode));
            let mut high=args.clone();high.push("--figure-finish=skin-contact".into());
            assert!(config(&high).unwrap().finish);high.push("--figure-finish=skin-contact".into());assert!(config(&high).is_none());
            let mut unknown=args.clone();unknown.push("--figure-finish=other".into());assert!(config(&unknown).is_none());
            for i in 0..args.len(){let mut missing=args.clone();missing.remove(i);assert!(config(&missing).is_none());}
            for s in ["--with-own-desk-check","--with-editor-routing","--with-resource-check","--verify-model=r18","--legacy-model","--with-walk-control","--with-walk-mode=body","--with-walk-form=mature","--with-ground-walk-check","--anything"]{
                let mut mixed=args.clone();mixed.push(s.into());assert!(config(&mixed).is_none());
            }
        }}
        assert!(package_args(&flags("chibi","package"))&&package_args(&flags("mature","package")));
        assert!(!package_args(&flags("chibi","support")));
        let skin="--figure-finish=skin-only".to_owned();
        let mut m=flags("mature","package");m.push(skin.clone());assert!(config(&m).is_some_and(|c|c.skin_only));assert!(package_args(&m));
        for extra in ["--classic-paint","--figure-finish=skin-contact","--figure-finish=skin-only","--with-walk-desk-handoff"]{let mut bad=m.clone();bad.push(extra.into());assert!(config(&bad).is_none());}
        for(form,mode)in[("chibi","package"),("mature","baseline"),("mature","support")]{let mut bad=flags(form,mode);bad.push(skin.clone());assert!(config(&bad).is_none());}
        let mut classic=flags("chibi","package");classic.push("--classic-paint".into());
        assert!(config(&classic).is_some_and(|c|c.classic));
        classic.push("--classic-paint".into());assert!(config(&classic).is_none());
        let mut control=flags("chibi","support");control.push("--classic-paint".into());assert!(config(&control).is_none());
        let mut package_desk=flags("chibi","package");package_desk.push("--with-walk-desk-handoff".into());assert!(desk_args(&package_desk));
        let mut desk=flags("chibi","support");desk.push("--with-walk-desk-handoff".into());assert!(desk_args(&desk));
        for flag in ["--with-walk-mirror","--with-walk-desk-handoff","--figure-finish=skin-contact","--with-own-desk-check"]{
            let mut mixed=desk.clone();mixed.push(flag.into());assert!(!desk_args(&mixed));
        }
        let mut other=flags("mature","support");other.push("--with-walk-desk-handoff".into());assert!(!desk_args(&other));
        let mut opposite=flags("mature","footfall");opposite.push("--with-walk-mirror".into());
        let reverse=config(&opposite).unwrap();assert_eq!((reverse.start(),reverse.target(),reverse.seed()),(TARGET,START,1));
        let standard=config(&flags("mature","footfall")).unwrap();
        let report=serde_json::json!({"schema":"private-native-walk-v1","cfg":reverse.json()});
        assert!(report_cfg_ok(reverse,&report));assert!(!report_cfg_ok(standard,&report));
        opposite.push("--with-walk-mirror".into());assert!(config(&opposite).is_none());
        assert!(config(&flags("mature","footfall")).is_some());
        assert!(config(&flags("chibi","footfall")).is_none());
        for mode in ["qslow","qstride"]{
            let a=flags("chibi",mode);let c=config(&a).unwrap();assert_eq!((c.form,c.mode),("chibi",mode));
            assert!(config(&flags("mature",mode)).is_none());
            assert!(!desk_args(&a));
            for flag in ["--with-walk-control","--with-walk-desk-handoff","--with-own-desk-check","--with-walk-mode=qslow","--with-walk-mode=qstride","--anything"]{
                let mut bad=a.clone();bad.push(flag.into());assert!(config(&bad).is_none());
            }
            let mut mirror=a.clone();mirror.push("--with-walk-mirror".into());let m=config(&mirror).unwrap();
            assert_eq!((m.start(),m.target(),m.seed()),(TARGET,START,1));
            let mut report=serde_json::json!({"schema":"private-native-walk-v1","cfg":m.json()});
            assert!(report_cfg_ok(m,&report));assert!(!report_cfg_ok(c,&report));
            report["cfg"]["figureFinish"]="skin-contact".into();assert!(!report_cfg_ok(m,&report));
            mirror.push("--with-walk-mirror".into());assert!(config(&mirror).is_none());
        }
        for form in ["chibi","mature"]{
            for mode in ["legacy","commit"]{
                let mut a=flags(form,"package");a.push(format!("--with-walk-raf={mode}"));
                assert_eq!(config(&a).unwrap().raf,Some(mode));
                a.push("--with-walk-raf=legacy".into());assert!(config(&a).is_none());
            }
            for extra in ["--with-walk-desk-handoff","--classic-paint","--figure-finish=skin-contact"]{
                let mut a=flags(form,"package");a.push("--with-walk-raf=commit".into());a.push(extra.into());assert!(config(&a).is_none());
            }
            let mut a=flags(form,"support");a.push("--with-walk-raf=commit".into());assert!(config(&a).is_none());
        }
        let mut hem=flags("chibi","package");hem.push("--with-walk-soft-hem".into());
        assert!(config(&hem).is_some_and(|c|c.soft_hem));
        let mut both=hem.clone();both.push("--with-walk-mirror".into());both.push("--with-walk-raf=commit".into());assert!(config(&both).is_some_and(|c|c.soft_hem));
        for extra in ["--with-walk-soft-hem","--with-walk-desk-handoff","--classic-paint","--figure-finish=skin-contact","--with-walk-raf=legacy"]{let mut bad=hem.clone();bad.push(extra.into());assert!(config(&bad).is_none());}
        for (form,mode) in [("mature","package"),("chibi","support"),("chibi","baseline")]{let mut bad=flags(form,mode);bad.push("--with-walk-soft-hem".into());assert!(config(&bad).is_none());}
        assert!(config(&flags("q","body")).is_none());
        assert!(config(&flags("chibi","candidate")).is_none());
    }
    #[test]
    fn one_ulp_mirror_coordinate_roundtrip_preserves_only_the_same_receipt(){
        let a=MotionRecord{point:[0.4,1.0],target:[0.6-0.2,1.0],outcome:MotionOutcome::Arrived,at:Some(29)};
        let mut b=a.clone();b.target[0]=0.4;assert!(same_walk_record(&a,&b));
        b.point[0]=0.401;assert!(!same_walk_record(&a,&b));b.point=a.point;b.at=Some(30);assert!(!same_walk_record(&a,&b));
    }
    #[test]
    fn walk_receipt_names_payload_and_report_bounds(){
        assert_eq!(frame_name(0).as_deref(),Some("walk-frame-000.png"));
        assert_eq!(frame_name(299).as_deref(),Some("walk-frame-299.png"));
        assert!(frame_name(300).is_none());assert!(frame_name(usize::MAX).is_none());
        let mut p=vec![0;33];p[..16].copy_from_slice(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR");
        p[16..20].copy_from_slice(&640u32.to_be_bytes());p[20..24].copy_from_slice(&520u32.to_be_bytes());
        assert!(png_ok(&p));assert!(!png_ok(&p[..32]));
        p[16..20].copy_from_slice(&1025u32.to_be_bytes());assert!(!png_ok(&p));
        let cfg=config(&flags("chibi","scale")).unwrap();
        let mut report=serde_json::json!({"schema":"private-native-walk-v1","cfg":cfg.json()});
        assert!(report_cfg_ok(cfg,&report));report["cfg"]["mode"]="body".into();assert!(!report_cfg_ok(cfg,&report));
        assert!(!near([f64::NAN,1.],START,0.001));assert!(near([0.4005,1.],START,0.001));
    }
}
