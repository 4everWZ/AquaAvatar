//! Reviewed local sidecars bound to fixed application-owned package entries.
use std::{fs,io::Read,path::Path};

pub(super) const FLOOR_REST_SHA:&str="7314ba7c7230f072771826b111756691038aeb014ead2686739d603cd9700a59";
const FLOOR_REST_BYTES:u64=394_888;
const FLOOR_REST_FILE:&str="mature-floor-rest.chart.json";

// Called with static application filenames, never an IPC-supplied path. Reject links, size changes and extra bytes.
pub(super) fn fixed_bytes(exe:&Path,name:&'static str,byte_count:u64)->Option<Vec<u8>>{
    if !exe.file_name().is_some_and(|n|n.eq_ignore_ascii_case("Aqua.exe")){return None;}
    let parent=exe.parent()?.canonicalize().ok()?;
    let models=parent.join("models");
    if models.canonicalize().ok().as_deref()!=Some(models.as_path())||
        !fs::symlink_metadata(&models).ok()?.is_dir(){return None;}
    let chart=models.join(name);
    let meta=fs::symlink_metadata(&chart).ok()?;
    if !meta.is_file()||meta.len()!=byte_count||chart.canonicalize().ok().as_deref()!=Some(chart.as_path()){return None;}
    let file=fs::File::open(chart).ok()?;
    if !file.metadata().ok()?.is_file()||file.metadata().ok()?.len()!=byte_count{return None;}
    let mut data=Vec::with_capacity(byte_count as usize);
    file.take(byte_count+1).read_to_end(&mut data).ok()?;
    (data.len() as u64==byte_count).then_some(data)
}
pub(super) fn mature_floor_rest(exe:&Path)->Option<Vec<u8>>{
    let data=fixed_bytes(exe,FLOOR_REST_FILE,FLOOR_REST_BYTES)?;
    super::walking_profile::sha_matches(&data,FLOOR_REST_SHA).then_some(data)
}
