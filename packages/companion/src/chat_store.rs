use super::world_state::LifeRecord;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
};
pub use super::life::now_unix_secs;

pub const MAX_MEMORIES: usize = 30;
const RECALL_MAX_CHARS: usize = 1800;

#[derive(Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct RoomSettings {
    full_room: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct MemoryEntry {
    pub id: u64,
    pub text: String,
    pub created_at: u64,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StoredTurn {
    pub user: String,
    pub assistant: String,
    pub reply_chars: usize,
    pub truncated: bool,
    pub completed: bool,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub struct PersistedState {
    pub version: u32,
    pub epoch: u64,
    pub summary: String,
    pub compaction_count: u32,
    pub last_prompt_tokens: usize,
    pub turns: Vec<StoredTurn>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct ArchiveRow {
    epoch: u64,
    user: String,
    assistant: String,
    ts: u64,
}

#[derive(Clone, Debug)]
pub struct ChatStore {
    root: Option<PathBuf>,
}

impl ChatStore {
    pub fn in_memory() -> Self {
        Self { root: None }
    }

    pub(crate) fn is_in_memory(&self) -> bool { self.root.is_none() }

    pub fn at_root(root: PathBuf) -> Self {
        Self { root: Some(root) }
    }

    // Only accept a character id already validated by character_pack::load.
    pub fn desktop(data: PathBuf, character: Option<&str>) -> Self {
        let base = data.join("desktop-v2");
        Self::at_root(match character {
            Some(id) => base.join("characters").join(id),
            None => base,
        })
    }

    fn pet_dir(&self, id: usize) -> Option<PathBuf> {
        self.root.as_ref().map(|r| r.join("pets").join(format!("pet-{id}")))
    }

    fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
        let Some(parent) = path.parent() else {
            return Err("invalid storage path".into());
        };
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let tmp = path.with_extension("json.tmp");
        {
            let mut file = fs::File::create(&tmp).map_err(|e| e.to_string())?;
            file.write_all(bytes).map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())?;
        }
        // rename replaces the existing file on Windows. Never unlink the
        // previous good state on a sharing violation or I/O failure.
        fs::rename(&tmp, path).map_err(|e| e.to_string())
    }

    pub fn load_full_room(&self, id: usize) -> bool {
        self.pet_dir(id)
            .and_then(|dir| fs::read(dir.join("room.json")).ok())
            .and_then(|bytes| serde_json::from_slice::<RoomSettings>(&bytes).ok())
            .unwrap_or_default()
            .full_room
    }

    pub fn save_full_room(&self, id: usize, full_room: bool) -> Result<(), String> {
        let Some(dir) = self.pet_dir(id) else {
            return Ok(());
        };
        let bytes = serde_json::to_vec(&RoomSettings { full_room }).map_err(|e| e.to_string())?;
        Self::atomic_write(&dir.join("room.json"), &bytes)
    }

    pub fn load_life(&self, id: usize) -> Option<LifeRecord> {
        let raw = fs::read(self.pet_dir(id)?.join("life.json")).ok()?;
        serde_json::from_slice(&raw).ok()
    }

    pub fn save_life(&self, id: usize, record: &LifeRecord) -> Result<(), String> {
        let Some(dir) = self.pet_dir(id) else { return Ok(()); };
        // The current renderer owns standing support. On disk we must retain
        // its bookmark and real history without making older readers parse a
        // new enum variant or either reader revive this receipt after restart.
        let bytes = if let Some(life) = record.life.rollback_safe_desktop_read()? {
            let mut saved = record.clone();
            saved.life = life;
            serde_json::to_vec(&saved)
        } else {
            serde_json::to_vec(record)
        }.map_err(|e| e.to_string())?;
        Self::atomic_write(&dir.join("life.json"), &bytes)
    }

    pub fn load_state(&self, id: usize) -> Option<PersistedState> {
        let path = self.pet_dir(id)?.join("state.json");
        let raw = fs::read(path).ok()?;
        let parsed: PersistedState = serde_json::from_slice(&raw).ok()?;
        (parsed.version == 1).then_some(parsed)
    }

    pub fn save_state(&self, id: usize, state: &PersistedState) -> Result<(), String> {
        let Some(dir) = self.pet_dir(id) else {
            return Ok(());
        };
        let bytes = serde_json::to_vec(state).map_err(|e| e.to_string())?;
        Self::atomic_write(&dir.join("state.json"), &bytes)
    }

    pub fn load_memories(&self, id: usize) -> Vec<MemoryEntry> {
        let Some(path) = self.pet_dir(id).map(|d| d.join("memories.json")) else {
            return Vec::new();
        };
        let Ok(raw) = fs::read(path) else {
            return Vec::new();
        };
        let mut list: Vec<MemoryEntry> = serde_json::from_slice(&raw).unwrap_or_default();
        list.sort_by_key(|m| m.id);
        list.truncate(MAX_MEMORIES);
        list
    }

    pub fn save_memories(&self, id: usize, memories: &[MemoryEntry]) -> Result<(), String> {
        let Some(dir) = self.pet_dir(id) else {
            return Ok(());
        };
        let mut sorted = memories.to_vec();
        sorted.sort_by_key(|m| m.id);
        sorted.truncate(MAX_MEMORIES);
        let bytes = serde_json::to_vec(&sorted).map_err(|e| e.to_string())?;
        Self::atomic_write(&dir.join("memories.json"), &bytes)
    }

    pub fn append_archive(&self, id: usize, epoch: u64, turns: &[StoredTurn]) -> Result<(), String> {
        let Some(dir) = self.pet_dir(id) else {
            return Ok(());
        };
        if turns.is_empty() {
            return Ok(());
        }
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("archive.jsonl"))
            .map_err(|e| e.to_string())?;
        let ts = now_unix_secs();
        for turn in turns {
            let row = ArchiveRow {
                epoch,
                user: turn.user.clone(),
                assistant: turn.assistant.clone(),
                ts,
            };
            let line = serde_json::to_string(&row).map_err(|e| e.to_string())?;
            writeln!(file, "{line}").map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Called under the session lock. If installing the new state fails, trim
    /// only the unpublished tail so a retry cannot duplicate archived turns.
    pub(crate) fn install_compaction(&self, id: usize, epoch: u64, turns: &[StoredTurn],
                                     state: &PersistedState) -> Result<(), String> {
        let Some(dir) = self.pet_dir(id) else { return Ok(()); };
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let file = OpenOptions::new().create(true).truncate(false).write(true).open(dir.join("archive.jsonl"))
            .map_err(|e| e.to_string())?;
        let checkpoint = file.metadata().map_err(|e| e.to_string())?.len();
        let result = self.append_archive(id, epoch, turns)
            .and_then(|_| file.sync_all().map_err(|e| e.to_string()))
            .and_then(|_| self.save_state(id, state));
        if result.is_err() {
            file.set_len(checkpoint).and_then(|_| file.sync_all()).map_err(|e| e.to_string())?;
        }
        result
    }

    pub fn archived_count(&self, id: usize) -> usize {
        let Some(path) = self.pet_dir(id).map(|d| d.join("archive.jsonl")) else {
            return 0;
        };
        let Ok(file) = fs::File::open(path) else {
            return 0;
        };
        BufReader::new(file).lines().map_while(Result::ok).count()
    }

    pub fn clear_session(&self, id: usize) -> Result<(), String> {
        let Some(dir) = self.pet_dir(id) else {
            return Ok(());
        };
        let paths = ["state.json.tmp", "archive.jsonl", "state.json"].map(|name| dir.join(name));
        // On Windows a readable original can still be locked against deletion. Reserve
        // delete access to every source before removing any; keep the handles through unlink.
        #[cfg(windows)]
        let mut delete_handles = Vec::new();
        for path in &paths {
            let meta = match fs::symlink_metadata(path) {
                Ok(meta) => meta,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) => return Err(err.to_string()),
            };
            if !meta.is_file() { return Err("对话存储不是普通文件。".into()); }
            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                const DELETE_ACCESS: u32 = 0x0001_0000;
                if meta.permissions().readonly() { return Err("对话存储是只读文件。".into()); }
                delete_handles.push(OpenOptions::new().access_mode(DELETE_ACCESS)
                    .open(path).map_err(|err| err.to_string())?);
            }
        }
        for path in &paths {
            match fs::remove_file(path) {
                Ok(()) => (),
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => (),
                Err(err) => return Err(err.to_string()),
            }
        }
        Ok(())
    }

    pub fn recall(&self, id: usize, query: &str, limit: usize, max_chars: usize) -> Option<String> {
        let path = self.pet_dir(id)?.join("archive.jsonl");
        let file = fs::File::open(path).ok()?;
        let tokens = query_tokens(query);
        if tokens.is_empty() {
            return None;
        }
        let mut scored: Vec<(usize, usize, String)> = Vec::new();
        for (idx, line) in BufReader::new(file).lines().map_while(Result::ok).enumerate() {
            let Ok(row) = serde_json::from_str::<ArchiveRow>(&line) else {
                continue;
            };
            let hay = format!("{} {}", row.user, row.assistant).to_lowercase();
            let hits = tokens.iter().filter(|tok| hay.contains(tok.as_str())).count();
            if hits > 0 {
                scored.push((hits, idx, format!("用户: {} | Aqua: {}", row.user, row.assistant)));
            }
        }
        if scored.is_empty() {
            return None;
        }
        scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
        let cap = max_chars.min(RECALL_MAX_CHARS);
        let mut out = String::new();
        for (_, _, snippet) in scored.into_iter().take(limit.max(1)) {
            let sep = if out.is_empty() { "" } else { " ; " };
            let next_len = out.chars().count() + sep.len() + snippet.chars().count();
            if next_len > cap {
                let remain = cap.saturating_sub(out.chars().count() + sep.len());
                if remain > 16 {
                    out.push_str(sep);
                    out.extend(snippet.chars().take(remain));
                }
                break;
            }
            out.push_str(sep);
            out.push_str(&snippet);
        }
        (!out.is_empty()).then_some(out)
    }
}

pub(crate) fn query_tokens(query: &str) -> Vec<String> {
    let mut set = HashSet::new();
    let non_ascii: Vec<char> = query
        .chars()
        .filter(|c| !c.is_ascii() && !c.is_whitespace())
        .collect();
    for pair in non_ascii.windows(2) {
        let s: String = pair.iter().collect();
        if !matches!(s.as_str(), "之前" | "上次" | "还记" | "记得" | "得吗" | "前几" | "几天") {
            set.insert(s);
        }
    }
    for word in query.split(|c: char| !c.is_ascii_alphanumeric()) {
        if word.len() >= 2 {
            set.insert(word.to_lowercase());
        }
    }
    set.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_root(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "aqua-chat-store-{tag}-{}",
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn failed_install_does_not_duplicate_sources_on_retry() {
        let root = temp_root("archive-retry");
        let store = ChatStore::at_root(root.clone());
        let turn = StoredTurn { user: "u".into(), assistant: "a".into(), reply_chars: 1,
                                truncated: false, completed: true };
        let turns = std::slice::from_ref(&turn);
        store.append_archive(1, 1, turns).unwrap();
        let blocked = store.pet_dir(1).unwrap().join("state.json.tmp");
        fs::create_dir(&blocked).unwrap();
        let state = PersistedState { version: 1, epoch: 3, ..Default::default() };
        assert!(store.install_compaction(1, 2, turns, &state).is_err());
        assert_eq!(store.archived_count(1), 1);
        fs::remove_dir(blocked).unwrap();
        store.install_compaction(1, 2, turns, &state).unwrap();
        assert_eq!(store.archived_count(1), 2);
        assert_eq!(store.load_state(1), Some(state));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn installed_character_records_never_alias_the_original_or_another_pack() {
        let root = temp_root("pack");
        let entry = MemoryEntry {
            id: 1,
            text: "test".into(),
            created_at: 1,
        };
        ChatStore::desktop(root.clone(), Some("drop"))
            .save_memories(1, &[entry])
            .unwrap();
        let reopen = |id| ChatStore::desktop(root.clone(), id).load_memories(1);
        assert!(reopen(None).is_empty() && reopen(Some("another")).is_empty());
        assert_eq!(reopen(Some("drop"))[0].text, "test");
        assert_eq!(
            ChatStore::desktop(root.clone(), None).root,
            Some(root.join("desktop-v2"))
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn persists_state_memories_archive_and_recall_isolated_per_pet() {
        let root = temp_root("isolated");
        let store = ChatStore::at_root(root.clone());

        let state = PersistedState {
            version: 1,
            epoch: 2,
            summary: "讨论了热白饭".into(),
            compaction_count: 1,
            last_prompt_tokens: 320,
            turns: vec![StoredTurn {
                user: "你好".into(),
                assistant: "我在".into(),
                reply_chars: 2,
                truncated: false,
                completed: true,
            }],
        };
        store.save_state(1, &state).unwrap();
        assert_eq!(store.load_state(1), Some(state));
        assert_eq!(store.load_state(2), None);

        // Legacy v1 state.json containing state_prefix/media_tags still loads cleanly.
        let legacy_json = br#"{"version":1,"epoch":1,"summary":"","compaction_count":0,"last_prompt_tokens":10,"turns":[{"user":"u","assistant":"a","state_prefix":"[state] {}","media_tags":[],"reply_chars":1,"truncated":false,"completed":true}]}"#;
        fs::write(root.join("pets").join("pet-2").join("state.json"), legacy_json).ok();
        let _ = fs::create_dir_all(root.join("pets").join("pet-2"));
        fs::write(root.join("pets").join("pet-2").join("state.json"), legacy_json).unwrap();
        assert_eq!(store.load_state(2).unwrap().turns[0].user, "u");

        store
            .save_memories(
                1,
                &[
                    MemoryEntry { id: 2, text: "喜欢热白饭".into(), created_at: 2 },
                    MemoryEntry { id: 1, text: "不要加班太晚".into(), created_at: 1 },
                ],
            )
            .unwrap();
        let loaded_mem = store.load_memories(1);
        assert_eq!(loaded_mem.iter().map(|m| m.id).collect::<Vec<_>>(), vec![1, 2]);
        assert!(store.load_memories(2).is_empty());

        store
            .append_archive(
                1,
                1,
                &[StoredTurn {
                    user: "灯塔和鲸鱼怎么样".into(),
                    assistant: "灯塔很亮".into(),
                    reply_chars: 4,
                    truncated: false,
                    completed: true,
                }],
            )
            .unwrap();
        assert_eq!(store.archived_count(1), 1);
        let recalled = store.recall(1, "之前聊过的灯塔", 3, 1800).unwrap();
        assert!(recalled.contains("灯塔"));

        store.clear_session(1).unwrap();
        assert_eq!(store.load_state(1), None);
        assert_eq!(store.archived_count(1), 0);
        assert_eq!(store.load_memories(1).len(), 2);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn in_memory_store_is_a_clean_noop() {
        let store = ChatStore::in_memory();
        store.save_state(1, &PersistedState::default()).unwrap();
        assert_eq!(store.load_state(1), None);
        assert_eq!(store.recall(1, "灯塔", 3, 1800), None);
    }
}
