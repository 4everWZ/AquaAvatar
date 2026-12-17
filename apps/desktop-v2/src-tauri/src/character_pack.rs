//! Desktop-only file boundary. The engine still owns sprite schema validation.
//! No request from a WebView ever opens a path. A successful load freezes the
//! manifest and just its referenced PNG/WebP files for this session.
use super::Result;
use serde::Deserialize;
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::Read,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::Path,
};
use windows_sys::Win32::Storage::FileSystem::{
    GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY,
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_SHARE_READ,
};

const MANIFEST: &str = "manifest.json";
const MIB: usize = 1024 * 1024;
const MAX_BYTES: usize = 64 * MIB;
const MAX_ATLAS: usize = 8 * MIB;

pub struct CharacterPack {
    pub id: String,
    pub name: String,
    assets: HashMap<String, Vec<u8>>,
}

impl CharacterPack {
    pub fn asset(&self, file: &str) -> Option<&[u8]> {
        self.assets.get(file).map(Vec::as_slice)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    api_version: u32,
    format: String,
    profile: String,
    form: String,
    character: Identity,
    atlases: HashMap<String, Atlas>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Identity {
    id: String,
    display_name: String,
}

#[derive(Deserialize)]
struct Atlas {
    file: String,
    mime: String,
}

fn safe_component(name: &str, dots: bool) -> bool {
    let stem = name.split('.').next().unwrap_or_default();
    let device = matches!(stem, "con" | "prn" | "aux" | "nul")
        || matches!(
            stem.as_bytes(),
            [b'c', b'o', b'm', b'1'..=b'9'] | [b'l', b'p', b't', b'1'..=b'9']
        );
    !device
        && name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && !name.contains("..")
        && name.bytes().all(|b| {
            b.is_ascii_lowercase()
                || b.is_ascii_digit()
                || matches!(b, b'-' | b'_')
                || (dots && b == b'.')
        })
}

// Pin each directory while its children are read. Inspect the opened handle
// itself, with reparse points disabled and no write/delete sharing.
fn open_local(path: &Path, directory: bool) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
        .map_err(|_| "无法打开本地角色包或所需素材。")?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: file owns the live handle and info is writable for this call.
    let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) };
    if ok == 0
        || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory
        || (!directory && info.nNumberOfLinks != 1)
    {
        return Err("角色包只支持本地普通文件与目录。".into());
    }
    Ok(file)
}

fn read_bounded(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let file = open_local(path, false)?;
    let size = file.metadata().map_err(|_| "无法检查角色素材。")?.len();
    if size == 0 || size > limit as u64 {
        return Err("角色素材超出大小限制或为空。".into());
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(size + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "无法读取角色素材。")?;
    if bytes.len() as u64 != size {
        return Err("读取期间角色素材发生变化。".into());
    }
    Ok(bytes)
}

pub fn load(root: &Path, id: &str) -> Result<CharacterPack> {
    if id.len() > 64 || !safe_component(id, false) || matches!(id, "aqua" | "dafeiyu" | "default") {
        return Err("无效或保留的角色标识。".into());
    }
    let _root = open_local(root, true)?;
    let folder = root.join(id);
    let _folder = open_local(&folder, true)?;
    let manifest = read_bounded(&folder.join(MANIFEST), MIB)?;
    let spec: Manifest = serde_json::from_slice(&manifest).map_err(|_| "角色清单格式错误。")?;
    let name = spec.character.display_name;
    if spec.api_version != 1
        || spec.format != "aqua-sprite-pack"
        || spec.profile != "full"
        || spec.form != "q"
        || spec.character.id != id
        || name.trim().is_empty()
        || name.chars().count() > 64
        || name.chars().any(char::is_control)
        || !(1..=64).contains(&spec.atlases.len())
    {
        return Err("角色标识、名称、精灵规格或图集数量无效。".into());
    }
    let mut remaining = MAX_BYTES - manifest.len();
    let mut assets = HashMap::from([(MANIFEST.to_owned(), manifest)]);
    for Atlas { file, mime } in spec.atlases.into_values() {
        let png = file.ends_with(".png") && mime == "image/png";
        let webp = file.ends_with(".webp") && mime == "image/webp";
        if file.len() > 255 || !safe_component(&file, true) || !(png || webp) {
            return Err("角色图集文件名或类型无效。".into());
        }
        if assets.contains_key(&file) {
            continue;
        }
        let bytes = read_bounded(&folder.join(&file), remaining.min(MAX_ATLAS))?;
        if bytes.len() < 12
            || (png && !bytes.starts_with(b"\x89PNG\r\n\x1a\n"))
            || (webp && (!bytes.starts_with(b"RIFF") || &bytes[8..12] != b"WEBP"))
        {
            return Err("角色图集文件头与声明不符。".into());
        }
        remaining -= bytes.len();
        assets.insert(file, bytes);
    }
    Ok(CharacterPack {
        id: id.into(),
        name,
        assets,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::{fs, path::PathBuf};

    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    fn fixture(label: &str) -> (Fixture, Value) {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../tmp")
            .join(format!("character-pack-{label}-{}", std::process::id()));
        fs::create_dir_all(root.parent().unwrap()).unwrap();
        fs::create_dir(&root).unwrap();
        let folder = root.join("mimi");
        fs::create_dir(&folder).unwrap();
        // Only signatures are needed at the file boundary. Decoding and clip
        // validation belong to the engine, not to the filesystem tests.
        fs::write(folder.join("face.png"), b"\x89PNG\r\n\x1a\nTEST").unwrap();
        fs::write(folder.join("idle.webp"), b"RIFF\x04\0\0\0WEBP").unwrap();
        let spec = json!({
            "apiVersion": 1, "format": "aqua-sprite-pack", "form": "q", "profile": "full",
            "character": { "id": "mimi", "displayName": "咪咪" },
            "hitZones": { "head": [0,0,1,0.5], "body": [0,0.5,1,1] },
            "atlases": {
                "pose": { "file": "idle.webp", "mime": "image/webp" },
                "face": { "file": "face.png", "mime": "image/png" }
            }
        });
        fs::write(folder.join(MANIFEST), spec.to_string()).unwrap();
        (Fixture(root), spec)
    }

    #[test]
    fn tailless_pack_is_a_closed_snapshot_even_after_a_failed_replacement() {
        let (root, spec) = fixture("snapshot");
        let folder = root.0.join("mimi");
        fs::write(folder.join("unlisted.png"), b"not listed").unwrap();
        let pack = load(&root.0, "mimi").unwrap();
        assert_eq!(pack.id, "mimi");
        assert_eq!(pack.name, "咪咪");
        assert_eq!(pack.asset(MANIFEST), Some(spec.to_string().as_bytes()));
        assert!(pack.asset("face.png").is_some());
        for file in [
            "unlisted.png",
            "other/face.png",
            "../manifest.json",
            "FACE.PNG",
        ] {
            assert!(pack.asset(file).is_none());
        }
        fs::write(folder.join("idle.webp"), b"bad WAVE data").unwrap();
        assert!(load(&root.0, "mimi").is_err());
        assert_eq!(pack.asset("idle.webp").unwrap(), b"RIFF\x04\0\0\0WEBP");
    }

    #[test]
    fn rejects_invalid_ids_mismatched_identity_paths_and_limits() {
        let (root, spec) = fixture("invalid");
        let file = root.0.join("mimi").join(MANIFEST);
        for id in [
            "", "../mimi", "Mimi", "aux", "com1", "default", "aqua", "dafeiyu",
        ] {
            assert_eq!(
                load(&root.0, id).err().as_deref(),
                Some("无效或保留的角色标识。")
            );
        }
        for path in [
            "../face.png",
            "sub\\face.png",
            "con.png",
            "/face.png",
            "x:face.png",
            "face%2epng",
            "idle.webp",
        ] {
            let mut bad = spec.clone();
            bad["atlases"]["face"]["file"] = json!(path);
            fs::write(&file, bad.to_string()).unwrap();
            assert_eq!(
                load(&root.0, "mimi").err().as_deref(),
                Some("角色图集文件名或类型无效。")
            );
        }
        let mut bad = spec.clone();
        bad["character"]["id"] = json!("same");
        fs::write(&file, bad.to_string()).unwrap();
        assert!(load(&root.0, "mimi").is_err());
        let mut bad = spec;
        for i in 0..63 {
            bad["atlases"][format!("a{i}")] = bad["atlases"]["face"].clone();
        }
        fs::write(&file, bad.to_string()).unwrap();
        assert!(load(&root.0, "mimi").is_err());
        File::create(&file)
            .unwrap()
            .set_len(MIB as u64 + 1)
            .unwrap();
        assert!(load(&root.0, "mimi").is_err());
    }

    #[test]
    fn rejects_hard_links_and_reparse_points() {
        let (root, _) = fixture("links");
        let path = root.0.join("mimi/face.png");
        let extra = root.0.join("outside.png");
        fs::hard_link(&path, &extra).unwrap();
        assert!(load(&root.0, "mimi").is_err());
        fs::remove_file(&path).unwrap();
        if std::os::windows::fs::symlink_file(&extra, &path).is_ok() {
            assert!(load(&root.0, "mimi").is_err());
        }
    }
}
