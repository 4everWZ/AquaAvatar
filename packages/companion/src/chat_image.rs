//! Opaque, single-run chat input. Not a path, message, memory, or serializable store type.
use base64::{engine::general_purpose::STANDARD, Engine};

pub struct SelectedPng(String);

impl SelectedPng {
    pub fn new(data: String) -> Result<Self, String> {
        const LIMIT: usize = 512 * 1024;
        if data.is_empty() || data.len() > 4 * LIMIT.div_ceil(3) {
            return Err("图片超过 512 KiB，请选择更小的图片。".into());
        }
        let bytes = STANDARD.decode(&data).map_err(|_| "无法读取这张图片。")?;
        if bytes.len() > LIMIT || bytes.len() < 33 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR") {
            return Err("只接受本次选中的 PNG 图片。".into());
        }
        let side = |offset| u32::from_be_bytes(bytes[offset..offset+4].try_into().unwrap());
        if !(1..=1536).contains(&side(16)) || !(1..=1536).contains(&side(20)) {
            return Err("图片尺寸过大，请先缩小。".into());
        }
        Ok(Self(data))
    }

    pub fn encoded(&self) -> &str { &self.0 }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_bounded_inline_png_only() {
        let seed = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSr8AAAAASUVORK5CYII=";
        assert!(SelectedPng::new(seed.to_owned()).is_ok());
        for input in ["", "file:///unselected.png", "https://example.invalid/no-fetch", "AAAA", "data:image/png;base64,AA=="] {
            assert!(SelectedPng::new(input.to_string()).is_err());
        }
        let mut bytes=STANDARD.decode(seed).unwrap(); bytes[16..20].copy_from_slice(&1537u32.to_be_bytes());
        assert!(SelectedPng::new(STANDARD.encode(bytes)).is_err());
        assert!(SelectedPng::new("A".repeat(700_000)).is_err());
    }
}
