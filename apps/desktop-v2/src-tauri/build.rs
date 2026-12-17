use std::{env, fs, path::PathBuf};

// Generate a small Windows resource from geometry so source builds don't need
// a copy of private character artwork or a separately installed image tool.
fn icon() -> PathBuf {
    let path = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("aqua.ico");
    // One 16 x 16 32-bit DIB with an AND mask.
    let mut ico = vec![
        0u8, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 104, 4, 0, 0, 22, 0, 0, 0,
    ];
    for word in [40u32, 16, 32, 1 | (32 << 16), 0, 1024, 0, 0, 0, 0] {
        ico.extend(word.to_le_bytes());
    }
    for y in 0..16i32 {
        for x in 0..16i32 {
            let inside = (x * 2 - 15).pow(2) + (y * 2 - 15).pow(2) < 225;
            let foam = (x - 5).pow(2) + (y - 11).pow(2) < 5;
            ico.extend(if !inside {
                [0; 4]
            } else if foam {
                [255, 240, 210, 255]
            } else {
                [225, (110 + y * 5) as u8, 30, 255]
            });
        }
    }
    ico.extend([0; 64]);
    if fs::read(&path).ok().as_deref() != Some(&ico) {
        fs::write(&path, ico).unwrap();
    }
    path
}

fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "pet_action",
        "pet_pack",
        "pet_region",
        "pet_room",
        "pet_stride",
        "pet_stride_frame",
        "pet_open_panel",
        "pet_set_pref",
        "pet_interact",
        "pet_life",
        "chat_action",
        "voice_action",
        "chat_draft",
        "memory_action",
    ]);
    let windows = tauri_build::WindowsAttributes::new().window_icon_path(icon());
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(manifest)
            .windows_attributes(windows),
    )
    .expect("compile Aqua Avatar resources");
}
