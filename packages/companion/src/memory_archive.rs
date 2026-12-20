//! Cold archive codec, storage backend seams, CJK hybrid tokenizer, and hash/date utilities.
//! Pure `std` implementation with zero external crates so `Cargo.lock` stays untouched.

use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
};

const AQZ_MAGIC: &[u8; 4] = b"AQZ1";
const AQZ_VERSION: u8 = 1;
const AQZ_HEADER_LEN: usize = 4 + 1 + 4 + 8;

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ArchiveError {
    Io(String),
    Corrupt(String),
}

impl From<std::io::Error> for ArchiveError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err.to_string())
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ArchiveTurn {
    pub source_id: String,
    #[serde(default)]
    pub episode_id: Option<String>,
    pub scope: String,
    pub character_id: String,
    pub user: String,
    pub assistant: String,
    pub timestamp: u64,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ArchivePointer {
    pub archive_vol: String,
    pub line_offset: u64,
    pub byte_offset: u64,
    pub byte_len: u64,
    pub checksum: String,
}

/// Pluggable compression codec seam (default `AqzCodec`; ready for future `zstd` feature).
pub trait ColdArchiveCodec: Send + Sync {
    fn extension(&self) -> &'static str;
    fn encode(&self, input: &[u8]) -> Vec<u8>;
    fn decode(&self, frame: &[u8]) -> Result<Vec<u8>, ArchiveError>;
}

/// Pluggable storage backend seam (ready for future `rusqlite` feature enablement).
pub trait StorageBackend {
    fn load_bytes(&self, key: &str) -> Result<Option<Vec<u8>>, ArchiveError>;
    fn save_bytes(&self, key: &str, bytes: &[u8]) -> Result<(), ArchiveError>;
    fn byte_len(&self, key: &str) -> u64;
}

/// Default atomic filesystem backend (writes temp file, fsync, rename).
pub struct FsStorageBackend {
    root: std::path::PathBuf,
}

impl FsStorageBackend {
    pub fn new(root: std::path::PathBuf) -> Self {
        Self { root }
    }
}

impl StorageBackend for FsStorageBackend {
    fn load_bytes(&self, key: &str) -> Result<Option<Vec<u8>>, ArchiveError> {
        let path = self.root.join(key);
        if !path.exists() {
            return Ok(None);
        }
        Ok(Some(fs::read(path)?))
    }

    fn save_bytes(&self, key: &str, bytes: &[u8]) -> Result<(), ArchiveError> {
        let path = self.root.join(key);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension("tmp");
        {
            let mut file = fs::File::create(&tmp)?;
            file.write_all(bytes)?;
            file.sync_all()?;
        }
        fs::rename(&tmp, &path)?;
        Ok(())
    }

    fn byte_len(&self, key: &str) -> u64 {
        fs::metadata(self.root.join(key)).map(|m| m.len()).unwrap_or(0)
    }
}

/// Deterministic std-only framed LZSS codec (`AQZ1` magic, u32 len, u64 FNV-1a checksum).
#[derive(Clone, Copy, Debug, Default)]
pub struct AqzCodec;

impl ColdArchiveCodec for AqzCodec {
    fn extension(&self) -> &'static str {
        "jsonl.aqz"
    }

    fn encode(&self, input: &[u8]) -> Vec<u8> {
        let compressed = lzss_compress(input);
        let mut out = Vec::with_capacity(AQZ_HEADER_LEN + compressed.len());
        out.extend_from_slice(AQZ_MAGIC);
        out.push(AQZ_VERSION);
        out.extend_from_slice(&(input.len() as u32).to_le_bytes());
        out.extend_from_slice(&fnv1a_64(input).to_le_bytes());
        out.extend_from_slice(&compressed);
        out
    }

    fn decode(&self, frame: &[u8]) -> Result<Vec<u8>, ArchiveError> {
        if frame.len() < AQZ_HEADER_LEN || &frame[0..4] != AQZ_MAGIC || frame[4] != AQZ_VERSION {
            return Err(ArchiveError::Corrupt("bad AQZ1 frame header".into()));
        }
        let expected_len = u32::from_le_bytes(frame[5..9].try_into().unwrap()) as usize;
        let expected_hash = u64::from_le_bytes(frame[9..17].try_into().unwrap());
        let decoded = lzss_decompress(&frame[AQZ_HEADER_LEN..], expected_len)?;
        if fnv1a_64(&decoded) != expected_hash {
            return Err(ArchiveError::Corrupt("AQZ1 checksum mismatch".into()));
        }
        Ok(decoded)
    }
}

pub fn append_archive_record(
    archive_dir: &Path,
    codec: &dyn ColdArchiveCodec,
    turn: &ArchiveTurn,
    line_offset: u64,
) -> Result<ArchivePointer, ArchiveError> {
    fs::create_dir_all(archive_dir)?;
    let month = month_key_from_unix(turn.timestamp);
    let vol_name = format!("{month}.{}", codec.extension());
    let vol_path = archive_dir.join(&vol_name);
    let json_line = serde_json::to_vec(turn).map_err(|e| ArchiveError::Io(e.to_string()))?;
    let frame = codec.encode(&json_line);
    let mut file = OpenOptions::new().create(true).append(true).open(vol_path)?;
    let byte_offset = file.seek(SeekFrom::End(0))?;
    file.write_all(&frame)?;
    file.sync_all()?;
    Ok(ArchivePointer {
        archive_vol: vol_name,
        line_offset,
        byte_offset,
        byte_len: frame.len() as u64,
        checksum: format!("{:016x}", fnv1a_64(&json_line)),
    })
}

pub fn read_archive_record(
    archive_dir: &Path,
    codec: &dyn ColdArchiveCodec,
    pointer: &ArchivePointer,
) -> Result<ArchiveTurn, ArchiveError> {
    if pointer.archive_vol.contains("..")
        || pointer.archive_vol.contains('/')
        || pointer.archive_vol.contains('\\')
    {
        return Err(ArchiveError::Corrupt("invalid archive volume name".into()));
    }
    let mut file = fs::File::open(archive_dir.join(&pointer.archive_vol))?;
    file.seek(SeekFrom::Start(pointer.byte_offset))?;
    let mut buf = vec![0u8; pointer.byte_len as usize];
    file.read_exact(&mut buf)?;
    let decoded = codec.decode(&buf)?;
    let actual_checksum = format!("{:016x}", fnv1a_64(&decoded));
    if actual_checksum != pointer.checksum {
        return Err(ArchiveError::Corrupt("checksum mismatch".into()));
    }
    serde_json::from_slice(&decoded).map_err(|e| ArchiveError::Corrupt(e.to_string()))
}

pub fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// Converts unix timestamp seconds to `YYYY-MM` in UTC (Howard Hinnant's civil-from-days).
pub fn month_key_from_unix(ts: u64) -> String {
    let days = (ts / 86_400) as i64 + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    if m <= 2 {
        y += 1;
    }
    format!("{y:04}-{m:02}")
}

/// Tokenizes text into ASCII lowercase words plus CJK 2-grams and 3-grams.
pub fn hybrid_tokens(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cjk_run: Vec<char> = Vec::new();
    let mut ascii_run = String::new();

    let flush_cjk = |run: &mut Vec<char>, out: &mut Vec<String>| {
        if run.is_empty() {
            return;
        }
        if run.len() == 1 {
            out.push(run[0].to_string());
        } else {
            for w in run.windows(2) {
                let gram: String = w.iter().collect();
                if !matches!(gram.as_str(), "之前" | "上次" | "记得" | "还记" | "什么" | "怎么" | "平时" | "喜欢") {
                    out.push(gram);
                }
            }
            for w in run.windows(3) {
                out.push(w.iter().collect());
            }
        }
        run.clear();
    };
    let flush_ascii = |run: &mut String, out: &mut Vec<String>| {
        if run.len() >= 2 {
            out.push(run.to_lowercase());
        }
        run.clear();
    };

    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            flush_cjk(&mut cjk_run, &mut out);
            ascii_run.push(ch);
        } else if matches!(ch as u32, 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF) {
            flush_ascii(&mut ascii_run, &mut out);
            cjk_run.push(ch);
        } else {
            flush_cjk(&mut cjk_run, &mut out);
            flush_ascii(&mut ascii_run, &mut out);
        }
    }
    flush_cjk(&mut cjk_run, &mut out);
    flush_ascii(&mut ascii_run, &mut out);
    out
}

fn lzss_compress(input: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos < input.len() {
        let flag_idx = out.len();
        out.push(0);
        let mut flags = 0u8;
        for bit in 0..8 {
            if pos >= input.len() {
                break;
            }
            let win_start = pos.saturating_sub(4095);
            let mut best_len = 0usize;
            let mut best_dist = 0usize;
            let max_len = (input.len() - pos).min(18);
            if max_len >= 3 {
                let mut cand = pos;
                while cand > win_start {
                    cand -= 1;
                    if input[cand] != input[pos] {
                        continue;
                    }
                    let mut len = 1usize;
                    while len < max_len && input[cand + len] == input[pos + len] {
                        len += 1;
                    }
                    if len > best_len {
                        best_len = len;
                        best_dist = pos - cand;
                        if len == max_len {
                            break;
                        }
                    }
                }
            }
            if best_len >= 3 {
                flags |= 1 << bit;
                let packed = (((best_dist as u16) & 0x0FFF) << 4) | (((best_len - 3) as u16) & 0x000F);
                out.extend_from_slice(&packed.to_le_bytes());
                pos += best_len;
            } else {
                out.push(input[pos]);
                pos += 1;
            }
        }
        out[flag_idx] = flags;
    }
    out
}

fn lzss_decompress(data: &[u8], expected_len: usize) -> Result<Vec<u8>, ArchiveError> {
    let mut out = Vec::with_capacity(expected_len);
    let mut i = 0usize;
    while i < data.len() && out.len() < expected_len {
        let flags = data[i];
        i += 1;
        for bit in 0..8 {
            if out.len() >= expected_len || i >= data.len() {
                break;
            }
            if (flags & (1 << bit)) != 0 {
                if i + 1 >= data.len() {
                    return Err(ArchiveError::Corrupt("truncated backref".into()));
                }
                let packed = u16::from_le_bytes([data[i], data[i + 1]]);
                i += 2;
                let dist = ((packed >> 4) & 0x0FFF) as usize;
                let len = (packed & 0x000F) as usize + 3;
                if dist == 0 || dist > out.len() {
                    return Err(ArchiveError::Corrupt("invalid backref distance".into()));
                }
                for _ in 0..len {
                    let b = out[out.len() - dist];
                    out.push(b);
                }
            } else {
                out.push(data[i]);
                i += 1;
            }
        }
    }
    if out.len() != expected_len {
        return Err(ArchiveError::Corrupt("decoded length mismatch".into()));
    }
    Ok(out)
}
