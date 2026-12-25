use sha2::{Digest,Sha256};
use std::{fs,io::Read,path::Path};

pub(super) const PROFILE:&str="r18-flow-ground-walk";
pub(super) const CONTACT_PHASE:&str="r18-contact-phase";
pub(super) const CONTACT_PHASE_ROUNDED:&str="r18-contact-phase-mature-rounded";
pub(super) const CONTACT_PHASE_HEEL:&str="r18-contact-phase-mature-heel-support";
#[cfg(test)]
pub(super) const Q:&str="27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d";
#[cfg(test)]
pub(super) const M:&str="95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe";
#[cfg(test)]
pub(super) const M_ROUNDED:&str="b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b";
#[cfg(test)]
pub(super) const M_HEEL:&str="04f11ccaf8fe4854c0d49b5b66dd02ff32092c44c5aea5303d83ac9f335fb809";
#[cfg(test)]
pub(super) const NAV:&str="13e70391626f8b1cceb94431b3f84a9905323c429a41a5a18527cdbbac9d340d";
#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase")]
struct Source { form:String,sha256:String,bytes:u64,features:Vec<String> }
#[derive(serde::Deserialize)]
struct Profile { version:u8,id:String,models:std::collections::HashMap<String,String> }
#[derive(serde::Deserialize)]
struct Resource { sha256:String,bytes:u64 }
#[derive(serde::Deserialize)]
struct Catalog { schema:u8,navigation:Resource,sources:std::collections::HashMap<String,Source>,profiles:Vec<Profile> }
static CATALOG:std::sync::LazyLock<Catalog>=std::sync::LazyLock::new(||{
    let catalog:Catalog=serde_json::from_str(include_str!("../../../../assets/rig-profiles.json")).expect("valid embedded rig catalog");
    assert_eq!(catalog.schema,1,"unsupported rig catalog schema");
    catalog
});
fn profile_descriptor(id:&str)->Option<&'static Profile>{CATALOG.profiles.iter().find(|p|p.id==id)}
fn source(profile:&str,form:&str)->Option<&'static Source>{
    let p=profile_descriptor(profile)?;
    CATALOG.sources.get(p.models.get(form)?).filter(|s|s.form==form)
}
#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Marker{version:u8,profile:String,chibi_sha256:String,mature_sha256:String,navigation_sha256:String}
fn marker_profile(bytes:&[u8])->Option<&'static str>{
    if bytes.len()>512{return None;}
    let m=serde_json::from_slice::<Marker>(bytes).ok()?;
    let p=profile_descriptor(&m.profile)?;
    (m.version==p.version&&model_digest(&m.profile,"chibi")==Some(m.chibi_sha256.as_str())
        &&model_digest(&m.profile,"mature")==Some(m.mature_sha256.as_str())
        &&m.navigation_sha256==CATALOG.navigation.sha256).then_some(p.id.as_str())
}

pub(super) fn sha_matches(bytes:&[u8],expected:&str)->bool{
    Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect::<String>()==expected
}
// Source identity stays in the catalog; behavior consumes named authored capabilities.
pub(super) fn rounded_family(profile:Option<&str>)->bool{
    profile.and_then(|p|source(p,"mature")).is_some_and(|s|s.features.iter().any(|f|f=="authoredTail"))
}
pub(super) fn model_digest(profile:&str,form:&str)->Option<&'static str>{source(profile,form).map(|s|s.sha256.as_str())}
pub(super) fn verify_asset(profile:&str,form:&str,bytes:&[u8])->bool{
    source(profile,form).is_some_and(|s|bytes.len() as u64==s.bytes&&sha_matches(bytes,&s.sha256))
}
pub(super) fn verify_navigation(bytes:&[u8])->bool{bytes.len() as u64==CATALOG.navigation.bytes&&sha_matches(bytes,&CATALOG.navigation.sha256)}
fn regular(path:&Path,expect:Option<u64>)->bool{
    fs::symlink_metadata(path).ok().is_some_and(|m|m.is_file()&&m.len()>0&&expect.is_none_or(|n|m.len()==n))
        && path.canonicalize().ok().as_deref()==Some(path)
}
fn file_hash(path:&Path,expected:&str,len:u64)->bool{
    if !regular(path,Some(len)){return false;}
    let Ok(mut f)=fs::File::open(path)else{return false;};
    let mut hash=Sha256::new();let mut buf=[0u8;64*1024];let mut total=0u64;
    loop{match f.read(&mut buf){Ok(0)=>break,Ok(n)=>{total+=n as u64;if total>len{return false;}hash.update(&buf[..n]);},Err(_)=>return false}}
    total==len&&hash.finalize().iter().map(|b|format!("{b:02x}")).collect::<String>()==expected
}
// Ordinary id, executable, exact desk-package marker, and permitted original
// argv lane are checked by the owner before calling this read-only function.
// Verify the pair once at startup, and each actual loaded byte array separately.
pub(super) fn admitted(exe:&Path)->Option<&'static str>{
    let parent=exe.parent()?.canonicalize().ok()?;
    let models=parent.join("models");
    if models.canonicalize().ok().as_deref()!=Some(models.as_path()){return None;}
    let path=models.join("walking-profile.json");
    if !regular(&path,None)||fs::symlink_metadata(&path).ok().is_none_or(|m|m.len()>512){return None;}
    let file=fs::File::open(path).ok()?;
    let mut bytes=Vec::new();file.take(513).read_to_end(&mut bytes).ok()?;
    let profile=marker_profile(&bytes)?;
    let q=source(profile,"chibi")?;let m=source(profile,"mature")?;
    (file_hash(&models.join("chibi.glb"),&q.sha256,q.bytes)
        &&file_hash(&models.join("mature.glb"),&m.sha256,m.bytes)
        &&file_hash(&models.join("navigation-policy.json"),&CATALOG.navigation.sha256,CATALOG.navigation.bytes)).then_some(profile)
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn heel_support_is_a_separate_exact_pair(){
        let raw=|version,profile,mature|serde_json::to_vec(&serde_json::json!({
            "version":version,"profile":profile,"chibiSha256":Q,
            "matureSha256":mature,"navigationSha256":NAV})).unwrap();
        assert_eq!(marker_profile(&raw(4,CONTACT_PHASE_HEEL,M_HEEL)),Some(CONTACT_PHASE_HEEL));
        assert_eq!(marker_profile(&raw(3,CONTACT_PHASE_ROUNDED,M_ROUNDED)),Some(CONTACT_PHASE_ROUNDED));
        for (v,p,m) in [(4,CONTACT_PHASE_HEEL,M_ROUNDED),(3,CONTACT_PHASE_ROUNDED,M_HEEL),(3,CONTACT_PHASE_HEEL,M_HEEL),
            (4,CONTACT_PHASE_ROUNDED,M_ROUNDED),(4,CONTACT_PHASE,M_HEEL),(1,PROFILE,M_HEEL),(4,CONTACT_PHASE_HEEL,M)]{
            assert_eq!(marker_profile(&raw(v,p,m)),None);
        }
        assert!(rounded_family(Some(CONTACT_PHASE_HEEL))&&rounded_family(Some(CONTACT_PHASE_ROUNDED)));
        assert!(!rounded_family(None)&&!rounded_family(Some(CONTACT_PHASE))&&!rounded_family(Some(PROFILE)));
        assert_eq!(model_digest(CONTACT_PHASE_HEEL,"chibi"),Some(Q));
        assert_eq!(model_digest(CONTACT_PHASE_HEEL,"mature"),Some(M_HEEL));
        assert_eq!(model_digest(CONTACT_PHASE_ROUNDED,"mature"),Some(M_ROUNDED));
        if let (Ok(old),Ok(heel))=(std::env::var("AQUA_HEEL_PROFILE_OLD"),std::env::var("AQUA_HEEL_PROFILE_CANDIDATE")){
            let b=fs::read(old).unwrap();let h=fs::read(heel).unwrap();
            assert_eq!(h.len(),13_453_620);
            assert!(verify_asset(CONTACT_PHASE_ROUNDED,"mature",&b)&&verify_asset(CONTACT_PHASE_HEEL,"mature",&h));
            assert!(!verify_asset(CONTACT_PHASE_ROUNDED,"mature",&h)&&!verify_asset(CONTACT_PHASE_HEEL,"mature",&b));
        }
    }
    #[test]
    fn rounded_mature_is_a_separate_exact_pair(){
        let raw=|version,profile,mature|serde_json::to_vec(&serde_json::json!({
            "version":version,"profile":profile,"chibiSha256":Q,
            "matureSha256":mature,"navigationSha256":NAV})).unwrap();
        assert_eq!(marker_profile(&raw(3,CONTACT_PHASE_ROUNDED,M_ROUNDED)),Some(CONTACT_PHASE_ROUNDED));
        for (v,p,m) in [(3,CONTACT_PHASE_ROUNDED,M),(2,CONTACT_PHASE,M_ROUNDED),(1,PROFILE,M_ROUNDED),
            (2,CONTACT_PHASE_ROUNDED,M_ROUNDED),(3,CONTACT_PHASE,M),(3,CONTACT_PHASE_ROUNDED,"unknown")]{
            assert_eq!(marker_profile(&raw(v,p,m)),None);
        }
        assert_eq!(model_digest(CONTACT_PHASE_ROUNDED,"chibi"),Some(Q));
        assert_eq!(model_digest(CONTACT_PHASE_ROUNDED,"mature"),Some(M_ROUNDED));
        assert_eq!(model_digest(CONTACT_PHASE,"mature"),Some(M));
        assert_eq!(model_digest("unknown","mature"),None);
        assert!(!verify_asset(CONTACT_PHASE_ROUNDED,"mature",b"unknown"));
        assert!(!verify_asset("unknown","chibi",b"unknown"));
        if let (Ok(source),Ok(candidate))=(std::env::var("AQUA_ROUNDED_PROFILE_SOURCE"),std::env::var("AQUA_ROUNDED_PROFILE_CANDIDATE")){
            let m=fs::read(Path::new(&source).join("mature.glb")).unwrap();
            let q=fs::read(Path::new(&source).join("chibi.glb")).unwrap();
            let c=fs::read(candidate).unwrap();
            assert!(verify_asset(CONTACT_PHASE,"mature",&m)&&verify_asset(CONTACT_PHASE_ROUNDED,"mature",&c));
            assert!(!verify_asset(CONTACT_PHASE_ROUNDED,"mature",&m)&&!verify_asset(CONTACT_PHASE,"mature",&c));
            assert!(verify_asset(CONTACT_PHASE_ROUNDED,"chibi",&q)&&verify_asset(CONTACT_PHASE,"chibi",&q));
        }
    }
    #[test]
    fn exact_version_profile_and_assets(){
        let mut marker=serde_json::json!({"version":1,"profile":PROFILE,"chibiSha256":Q,
            "matureSha256":M,"navigationSha256":NAV});
        assert_eq!(marker_profile(&serde_json::to_vec(&marker).unwrap()), Some(PROFILE));
        for key in ["chibiSha256","matureSha256","navigationSha256","profile"]{
            let old=marker[key].clone();marker[key]="wrong".into();
            assert_eq!(marker_profile(&serde_json::to_vec(&marker).unwrap()), None);marker[key]=old;
        }
        marker["version"]=2.into();assert_eq!(marker_profile(&serde_json::to_vec(&marker).unwrap()), None);
        marker["profile"]=CONTACT_PHASE.into();assert_eq!(marker_profile(&serde_json::to_vec(&marker).unwrap()),Some(CONTACT_PHASE));
        marker["version"]=1.into();assert_eq!(marker_profile(&serde_json::to_vec(&marker).unwrap()),None);
        marker["profile"]=PROFILE.into();marker["unexpected"]=true.into();
        assert_eq!(marker_profile(&serde_json::to_vec(&marker).unwrap()), None);
        assert!(!verify_asset(PROFILE,"chibi",b"old"));assert!(!verify_asset(PROFILE,"mature",b"wrong"));
        assert!(!verify_asset(PROFILE,"other",b""));assert!(!verify_navigation(b"wrong weights"));
        assert_eq!(admitted(Path::new("missing/Aqua.exe")),None);
    }
}
