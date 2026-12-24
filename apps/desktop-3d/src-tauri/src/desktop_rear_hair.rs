//! Optional display-only chart shipped beside one exact reviewed isolated Q package.
use sha2::{Digest,Sha256};
use std::{fs,io::Read,path::Path};
pub(super) const CHART_SHA:&str="21e3eba9742807522bba3babb645596cafaf6d16d4d1122f8b61ae29a32c067d";
pub(super) const CHART_BYTES:u64=171_977;
pub(super) const CHART_NAME:&str="q-rear-34-35.png";

pub(super) fn classic(args:&[String])->bool{args.iter().any(|a|a=="--classic-paint")}
/// Visual-only rollback is transparent to previously admitted ordinary package lanes.
pub(super) fn strip_classic(args:&[String])->Option<Vec<String>>{
    if args.iter().filter(|a|a.as_str()=="--classic-paint").count()>1||classic(args)&&args.iter().any(|a|matches!(a.as_str(),"--figure-finish=skin-contact"|"--figure-finish=skin-only")){return None;}
    Some(args.iter().filter(|a|a.as_str()!="--classic-paint").cloned().collect())
}
fn chart_matches(bytes:&[u8])->bool{
    bytes.len() as u64==CHART_BYTES&&bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        &&bytes.get(16..24)==Some(&[0,0,2,0,0,0,3,0][..])
        &&Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect::<String>()==CHART_SHA
}
/// Caller already owns the exact preview/package/epoch/actual Q digest gate. No caller paths.
pub(super) fn read_chart(exe:&Path)->Option<Vec<u8>>{
    if !exe.file_name().is_some_and(|n|n.eq_ignore_ascii_case("Aqua.exe")){return None;}
    let parent=exe.parent()?.canonicalize().ok()?;
    let models=parent.join("models");
    if models.canonicalize().ok().as_deref()!=Some(models.as_path())||
        !fs::symlink_metadata(&models).ok()?.is_dir(){return None;}
    let chart=models.join(CHART_NAME);
    let meta=fs::symlink_metadata(&chart).ok()?;
    if !meta.is_file()||meta.len()!=CHART_BYTES||chart.canonicalize().ok().as_deref()!=Some(chart.as_path()){return None;}
    let file=fs::File::open(chart).ok()?;
    if !file.metadata().ok()?.is_file()||file.metadata().ok()?.len()!=CHART_BYTES{return None;}
    let mut data=Vec::with_capacity(CHART_BYTES as usize);
    file.take(CHART_BYTES+1).read_to_end(&mut data).ok()?;
    chart_matches(&data).then_some(data)
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn exact_visual_only_option_and_fixed_chart(){
        let a=["--full-rate","--classic-paint"].map(str::to_owned).to_vec();
        assert_eq!(strip_classic(&a),Some(vec![a[0].clone()]));
        let mut d=a.clone();d.push("--classic-paint".into());assert!(strip_classic(&d).is_none());
        assert!(classic(&a));assert!(!classic(&a[..1]));
        assert!(!chart_matches(b"not a chart"));assert!(!chart_matches(&vec![0;CHART_BYTES as usize]));
        assert!(read_chart(Path::new("not-an-install/Aqua.exe")).is_none());
        assert!(read_chart(Path::new("not-an-install/other.exe")).is_none());
    }
}
