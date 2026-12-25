//! The original Q-only policy and a separately named dual-form candidate. Marker is distribution metadata,
//! not a policy grant. Native actual-load generation and the WebView digest
//! must still agree before cadence admission. No new cursor/window permissions.
use serde::Deserialize;
use sha2::{Digest,Sha256};
use std::{fs,io::Read,path::Path};
pub(super) const PROFILE:&str="q-quiet-30hz";
pub(super) const DUAL_PROFILE:&str="qm-quiet-30hz";
pub(super) const ROUNDED_DUAL_PROFILE:&str="qm-quiet-30hz-mature-rounded";
pub(super) const HEEL_DUAL_PROFILE:&str="qm-quiet-30hz-mature-heel-support";
pub(super) const OBSERVER:&str="--with-idle-package-observer";
const Q:&str=super::COMBINED_Q_DESK_SHA;
const FULL:&str="--full-rate";
const FINISH:&str="--figure-finish=skin-contact";
const Q_SIZE:u64=24_437_544;
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Marker {version:u8,profile:String,chibi_sha256:String}
const REAR_TRIAL:&str="q-rear-paint-quiet-30hz-trial";
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct RearTrialMarker {version:u8,profile:String,chibi_sha256:String,chart_sha256:String}
fn rear_trial_marker_bytes(bytes:&[u8])->bool{
    bytes.len()<=512&&matches!(serde_json::from_slice::<RearTrialMarker>(bytes),Ok(m)
        if m.version==2&&m.profile==REAR_TRIAL&&m.chibi_sha256==Q&&m.chart_sha256==super::rear_hair::CHART_SHA)
}
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct DualMarker {version:u8,profile:String,chibi_sha256:String,mature_sha256:String,chart_sha256:String}
fn dual_marker_profile(bytes:&[u8],walking:Option<&str>)->Option<&'static str>{
    use super::walking_profile as walk;
    if bytes.len()>512{return None;}
    let m=serde_json::from_slice::<DualMarker>(bytes).ok()?;
    if m.chibi_sha256!=Q||m.chart_sha256!=super::rear_hair::CHART_SHA{return None;}
    let walking=walking?;
    if walk::model_digest(walking,"mature")!=Some(m.mature_sha256.as_str())||walk::model_digest(walking,"chibi")!=Some(m.chibi_sha256.as_str()){return None;}
    let profile=dual_for_walking(Some(walking))?;
    let version=match profile {DUAL_PROFILE=>3,ROUNDED_DUAL_PROFILE=>4,HEEL_DUAL_PROFILE=>5,_=>return None};
    (m.version==version&&m.profile==profile).then_some(profile)
}
// Status must report the exact admitted pair, not the previous rounded alias.
pub(super) fn dual_for_walking(walking:Option<&str>)->Option<&'static str>{
    use super::walking_profile as walk;
    match walking{
        Some(walk::PROFILE|walk::CONTACT_PHASE)=>Some(DUAL_PROFILE),
        Some(walk::CONTACT_PHASE_ROUNDED)=>Some(ROUNDED_DUAL_PROFILE),
        Some(walk::CONTACT_PHASE_HEEL)=>Some(HEEL_DUAL_PROFILE),_=>None
    }
}
pub(super) fn rear_trial_marker(exe:&Path,walking:Option<&str>)->bool{
    if !exe.file_name().is_some_and(|n|n.eq_ignore_ascii_case("Aqua.exe")){return false;}
    let Some(parent)=exe.parent().and_then(|p|p.canonicalize().ok())else{return false;};
    let models=parent.join("models");
    if models.canonicalize().ok().as_deref()!=Some(models.as_path()){return false;}
    let path=models.join("idle-profile.json");
    if !regular(&path,None)||fs::symlink_metadata(&path).ok().is_none_or(|m|m.len()>512){return false;}
    let Ok(file)=fs::File::open(path)else{return false;};let mut bytes=Vec::with_capacity(513);
    file.take(513).read_to_end(&mut bytes).is_ok()&&(rear_trial_marker_bytes(&bytes)||dual_marker_profile(&bytes,walking).is_some())
}
fn marker(bytes:&[u8])->bool{
    bytes.len()<=512&&matches!(serde_json::from_slice::<Marker>(bytes),Ok(m) if m.version==1&&m.profile==PROFILE&&m.chibi_sha256==Q)
}
// Existing ordinary desk/walking qualification recognizes only these optional
// exact switches. --full-rate must not withdraw the unrelated certified desk.
pub(super) fn normal_args(args:&[String])->bool{
    args.len()<=2&&args.iter().all(|a|matches!(a.as_str(),FULL|FINISH))
        &&args.iter().filter(|a|a.as_str()==FULL).count()<=1
        &&args.iter().filter(|a|a.as_str()==FINISH).count()<=1
}
pub(super) fn observer_args(args:&[String])->bool{
    let required=["--verify-actions","--require-isolated-preview",OBSERVER];
    let rollback=args.iter().filter(|a|a.as_str()==FULL).count();
    let finish=args.iter().filter(|a|a.as_str()==FINISH).count();
    rollback<=1&&finish<=1&&args.len()==required.len()+rollback+finish&&required.iter().all(|flag|args.iter().any(|a|a==flag))
}
pub(super) fn ordinary_policy_args(args:&[String],observer:bool)->bool{
    // The exact, reviewed dual package below decides whether the optional
    // finish is eligible. Full-rate always withdraws cadence only.
    !args.iter().any(|a|a==FULL)
        &&(normal_args(args)||observer&&observer_args(args))
}
pub(super) fn requested_observer()->bool{std::env::args().any(|a|a==OBSERVER)}
pub(super) fn observer_admitted(identifier:&str,args:&[String])->bool{
    identifier==super::PREVIEW_ID&&observer_args(args)
        &&std::env::current_exe().ok().is_some_and(|p|p.file_name().is_some_and(|n|n.eq_ignore_ascii_case("Aqua.exe")))
        &&super::packaged_models().is_some_and(|p| {
            let Some(p)=p.canonicalize().ok()else{return false;};
            ["chibi.glb","mature.glb","navigation-policy.json"].iter().all(|n|regular(&p.join(n),None))
        })&&crate::bubble_edge::host::on_named_non_input_scratch_desktop()&&super::verification::scratch_review_profile().is_some()
}
fn regular(path:&Path,size:Option<u64>)->bool{
    fs::symlink_metadata(path).ok().is_some_and(|m|m.is_file()&&m.len()>0&&size.is_none_or(|n|m.len()==n))
        &&path.canonicalize().ok().as_deref()==Some(path)
}
fn q_digest(path:&Path)->bool{
    let Ok(mut file)=fs::File::open(path)else{return false;};
    let mut total=0u64;let mut hash=Sha256::new();let mut buf=[0u8;64*1024];
    loop{match file.read(&mut buf){
        Ok(0)=>break,Ok(n)=>{total+=n as u64;if total>Q_SIZE{return false;}hash.update(&buf[..n]);},Err(_)=>return false
    }}
    total==Q_SIZE&&hash.finalize().iter().map(|b|format!("{b:02x}")).collect::<String>()==Q
}
pub(super) fn admitted(exe:&Path,args:&[String],observer:bool,walking:Option<&str>,allow_rear_trial:bool)->Option<&'static str>{
    if !ordinary_policy_args(args,observer)||!exe.file_name().is_some_and(|n|n.eq_ignore_ascii_case("Aqua.exe")){return None;}
    let parent=exe.parent().and_then(|p|p.canonicalize().ok())?;
    let models=parent.join("models");
    if models.canonicalize().ok().as_deref()!=Some(models.as_path()){return None;}
    let path=models.join("idle-profile.json");let q=models.join("chibi.glb");
    if !regular(&path,None)||fs::symlink_metadata(&path).ok().is_none_or(|m|m.len()>512)||!regular(&q,Some(Q_SIZE)){return None;}
    let file=fs::File::open(path).ok()?;let mut bytes=Vec::with_capacity(513);
    if file.take(513).read_to_end(&mut bytes).is_err(){return None;}
    // The dual candidate reuses the existing walking verified pair, not a
    // claimed desk profile for M. The original Q-only and rear-paint rules
    // keep their original scope and rollback. All actual loads are checked again.
    let profile=marker_profile(&bytes,walking,allow_rear_trial)?;
    if !finish_profile_allowed(args,profile){return None;}
    ((walking.and_then(|p|super::walking_profile::model_digest(p,"chibi"))==Some(Q))||q_digest(&q)).then_some(profile)
}
fn finish_profile_allowed(args:&[String],profile:&str)->bool{
    !args.iter().any(|a|a==FINISH)||matches!(profile,ROUNDED_DUAL_PROFILE|HEEL_DUAL_PROFILE)
}
fn marker_profile(bytes:&[u8],walking:Option<&str>,allow_rear_trial:bool)->Option<&'static str>{
    if marker(bytes)||allow_rear_trial&&rear_trial_marker_bytes(bytes){Some(PROFILE)}
    else if allow_rear_trial{dual_marker_profile(bytes,walking)}
    else{None}
}
#[cfg(test)]
mod tests{
    use super::*;
    fn args(x:&[&str])->Vec<String>{x.iter().map(|s|s.to_string()).collect()}
    #[test] fn ordinary_and_observer_lanes_are_distinct(){
        let normal=|x:&[&str]|normal_args(&args(x));let policy=|x:&[&str],o|ordinary_policy_args(&args(x),o);
        assert!(normal(&[])&&normal(&[FULL])&&normal(&[FINISH,FULL])&&normal(&[FULL,FINISH]));
        assert!(!normal(&[FULL,FULL])&&!normal(&["--with-idle-30hz"])&&!normal(&[OBSERVER]));
        assert!(policy(&[],false));assert!(!policy(&[FULL],false));assert!(policy(&[FINISH],false));assert!(!policy(&[FINISH,FULL],false));assert!(!policy(&[FULL,FINISH],false));
        let test=["--verify-actions","--require-isolated-preview",OBSERVER];
        assert!(observer_args(&args(&test))&&policy(&test,true)&&!policy(&test,false));
        for extra in ["--with-resource-check","--with-idle-30hz","--with-ground-walk-check","--verify-model=x","--verify-actions","--figure-finish=skin-only",OBSERVER]{
            let mut x=test.to_vec();x.push(extra);assert!(!observer_args(&args(&x))&&!policy(&x,true));
        }
        let rollback=["--verify-actions","--require-isolated-preview",OBSERVER,FULL];
        assert!(observer_args(&args(&rollback))&&!policy(&rollback,true));
        let finish=[test[0],test[1],test[2],FINISH];
        let full_finish=[test[0],test[1],test[2],FINISH,FULL];
        assert!(observer_args(&args(&finish))&&policy(&finish,true)&&!policy(&finish,false));
        assert!(observer_args(&args(&full_finish))&&!policy(&full_finish,true));
        let duplicate=[test[0],test[1],test[2],FINISH,FINISH];
        assert!(!observer_args(&args(&duplicate))&&!policy(&duplicate,true));
        for p in [PROFILE,DUAL_PROFILE]{assert!(!finish_profile_allowed(&args(&[FINISH]),p));}
        for p in [ROUNDED_DUAL_PROFILE,HEEL_DUAL_PROFILE]{assert!(finish_profile_allowed(&args(&[FINISH]),p));}
        assert!(!observer_args(&args(&test[1..])));
        assert!(!observer_admitted("local.aqua.desktop3d",&args(&test)));
    }
    #[test] fn rear_trial_is_separate_exact_schema(){
        let mut m=serde_json::json!({"version":2,"profile":REAR_TRIAL,"chibiSha256":Q,"chartSha256":super::super::rear_hair::CHART_SHA});
        let b=serde_json::to_vec(&m).unwrap();assert!(rear_trial_marker_bytes(&b));assert!(!marker(&b));
        for (k,v) in [("version",serde_json::json!(1)),("profile",serde_json::json!(PROFILE)),("chibiSha256",serde_json::json!("old")),("chartSha256",serde_json::json!("different")),("extra",serde_json::json!(true))] {
            let mut bad=m.clone();bad[k]=v;assert!(!rear_trial_marker_bytes(&serde_json::to_vec(&bad).unwrap()));
        }
        m.as_object_mut().unwrap().remove("chartSha256");assert!(!rear_trial_marker_bytes(&serde_json::to_vec(&m).unwrap()));
        let mut large=b.clone();large.resize(513,b' ');assert!(!rear_trial_marker_bytes(&large));
    }
    #[test] fn dual_marker_requires_both_existing_certified_models_and_paint(){
        let m=serde_json::json!({"version":3,"profile":DUAL_PROFILE,"chibiSha256":Q,"matureSha256":super::super::walking_profile::M,"chartSha256":super::super::rear_hair::CHART_SHA});
        let b=serde_json::to_vec(&m).unwrap();
        assert_eq!(marker_profile(&b,Some(super::super::walking_profile::PROFILE),true),Some(DUAL_PROFILE));
        assert_eq!(marker_profile(&b,None,true),None);assert_eq!(marker_profile(&b,Some(super::super::walking_profile::PROFILE),false),None);
        assert!(!marker(&b)&&!rear_trial_marker_bytes(&b));
        for k in ["version","profile","chibiSha256","matureSha256","chartSha256","unexpected"] {
            let mut bad=m.clone();bad[k]="wrong".into();assert!(dual_marker_profile(&serde_json::to_vec(&bad).unwrap(),Some(super::super::walking_profile::PROFILE)).is_none());
        }
        let q=serde_json::to_vec(&serde_json::json!({"version":1,"profile":PROFILE,"chibiSha256":Q})).unwrap();
        assert_eq!(marker_profile(&q,Some(super::super::walking_profile::PROFILE),true),Some(PROFILE));
        assert_eq!(marker_profile(&q,None,false),Some(PROFILE));
        let rear=serde_json::to_vec(&serde_json::json!({"version":2,"profile":REAR_TRIAL,"chibiSha256":Q,"chartSha256":super::super::rear_hair::CHART_SHA})).unwrap();
        assert_eq!(marker_profile(&rear,Some(super::super::walking_profile::PROFILE),true),Some(PROFILE));assert_eq!(marker_profile(&rear,Some(super::super::walking_profile::PROFILE),false),None);
        assert!(admitted(Path::new("missing/Aqua.exe"),&args(&[FULL]),false,Some(super::super::walking_profile::PROFILE),true).is_none());
    }
    #[test] fn heel_dual_requires_its_own_walking_pair(){
        use super::super::walking_profile as walk;
        let mut m=serde_json::json!({"version":5,"profile":HEEL_DUAL_PROFILE,"chibiSha256":Q,
            "matureSha256":walk::M_HEEL,"chartSha256":super::super::rear_hair::CHART_SHA});
        let b=serde_json::to_vec(&m).unwrap();
        assert_eq!(marker_profile(&b,Some(walk::CONTACT_PHASE_HEEL),true),Some(HEEL_DUAL_PROFILE));
        assert_eq!(dual_for_walking(Some(walk::CONTACT_PHASE_HEEL)),Some(HEEL_DUAL_PROFILE));
        assert_eq!(dual_for_walking(Some(walk::CONTACT_PHASE_ROUNDED)),Some(ROUNDED_DUAL_PROFILE));
        for p in [None,Some(walk::PROFILE),Some(walk::CONTACT_PHASE),Some(walk::CONTACT_PHASE_ROUNDED)]{
            assert_eq!(marker_profile(&b,p,true),None);
        }
        assert_eq!(marker_profile(&b,Some(walk::CONTACT_PHASE_HEEL),false),None);
        m["matureSha256"]=walk::M_ROUNDED.into();
        assert_eq!(marker_profile(&serde_json::to_vec(&m).unwrap(),Some(walk::CONTACT_PHASE_HEEL),true),None);
        m["version"]=4.into();m["profile"]=ROUNDED_DUAL_PROFILE.into();
        assert_eq!(marker_profile(&serde_json::to_vec(&m).unwrap(),Some(walk::CONTACT_PHASE_HEEL),true),None);
        assert_eq!(marker_profile(&serde_json::to_vec(&m).unwrap(),Some(walk::CONTACT_PHASE_ROUNDED),true),Some(ROUNDED_DUAL_PROFILE));
    }
    #[test] fn rounded_dual_requires_its_own_walking_pair(){
        use super::super::walking_profile as walk;
        let mut m=serde_json::json!({"version":4,"profile":ROUNDED_DUAL_PROFILE,"chibiSha256":Q,
            "matureSha256":walk::M_ROUNDED,"chartSha256":super::super::rear_hair::CHART_SHA});
        let b=serde_json::to_vec(&m).unwrap();
        assert_eq!(marker_profile(&b,Some(walk::CONTACT_PHASE_ROUNDED),true),Some(ROUNDED_DUAL_PROFILE));
        for p in [None,Some(walk::PROFILE),Some(walk::CONTACT_PHASE),Some("unknown")]{
            assert_eq!(marker_profile(&b,p,true),None);
        }
        assert_eq!(marker_profile(&b,Some(walk::CONTACT_PHASE_ROUNDED),false),None);
        m["version"]=3.into();m["profile"]=DUAL_PROFILE.into();m["matureSha256"]=walk::M.into();
        let old=serde_json::to_vec(&m).unwrap();
        assert_eq!(marker_profile(&old,Some(walk::PROFILE),true),Some(DUAL_PROFILE));
        assert_eq!(marker_profile(&old,Some(walk::CONTACT_PHASE_ROUNDED),true),None);
    }
    #[test] fn marker_and_package_are_bounded_exact(){
        let m=serde_json::json!({"version":1,"profile":PROFILE,"chibiSha256":Q});let b=serde_json::to_vec(&m).unwrap();
        assert!(marker(&b));
        for (key,value) in [("version",serde_json::json!(2)),("profile",serde_json::json!("other")),("chibiSha256",serde_json::json!("old")),("extra",serde_json::json!(true))]{
            let mut bad=m.clone();bad[key]=value;assert!(!marker(&serde_json::to_vec(&bad).unwrap()));
        }
        let mut large=b.clone();large.resize(513,b' ');assert!(!marker(&large));
        let duplicate=format!("{{\"version\":1,\"version\":1,\"profile\":\"{PROFILE}\",\"chibiSha256\":\"{Q}\"}}");
        assert!(!marker(duplicate.as_bytes()));
        assert!(admitted(Path::new("missing/Aqua.exe"),&[],false,None,false).is_none());
        assert!(admitted(Path::new("missing/aqua-desktop-3d.exe"),&[],false,None,false).is_none());
    }
}
