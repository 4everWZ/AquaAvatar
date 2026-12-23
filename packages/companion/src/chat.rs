use super::{
    chat_store::{now_unix_secs, ChatStore, MemoryEntry, PersistedState, StoredTurn, MAX_MEMORIES},
    context_compiler::CompactionBudget,
    life::{Clock, Life, LifeSnapshot},
    reading::{BookInfo, ReadingAction, ReadingUnit},
    world_state::{WorldState, WorldStateSnapshot},
};
use serde::Serialize;
use crate::chat_image::SelectedPng;
#[path = "chat_attention.rs"]
mod chat_attention;
pub use self::chat_attention::{AttentionReview, AttentionReviewStatus, EdgePreference};
#[path = "chat_voice.rs"]
mod voice;
pub use self::voice::{VoiceClip, VoiceWire};
#[path = "chat_autonomy.rs"]
mod chat_autonomy;
use chat_autonomy::{AutonomyRun, AutonomySession};
use std::{
    collections::VecDeque,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread,
    time::Instant,
};

const PET_COUNT: usize = 4;
const MAX_INPUT: usize = 4_000;
const MAX_REPLY: usize = 12_000;
const MAX_MEMORY_CHARS: usize = 256;
const DEFAULT_CTX_SIZE: usize = 32_768;
const DEFAULT_PERSONA_TOKENS: usize = 120;

fn reply_reserve(window: usize) -> usize {
    (window / 8).clamp(64, 1024)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ActivityPhase {
    Idle,
    Thinking,
    Speaking,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct Message {
    pub role: String,
    pub text: String,
}

#[derive(Debug, PartialEq)]
pub enum Failure {
    Offline(&'static str),
    Reply(&'static str),
}

impl From<&'static str> for Failure {
    fn from(value: &'static str) -> Self {
        Self::Offline(value)
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ProbeMeta { pub ctx_size: Option<usize>, pub persona_tokens: Option<usize>, pub vision: bool, pub voice_clip: bool, pub mandarin_asr: bool }

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChatDoneMeta {
    pub prompt_tokens: Option<usize>,
    pub cached_tokens: Option<usize>,
    pub life_invites: bool,
}

#[derive(Clone, Debug)]
pub struct ChatRequest {
    pub messages: Vec<Message>,
    pub scene: String,
    pub summary: Option<String>,
    pub memories: Vec<String>,
    pub max_tokens: usize,
    pub reset_cache: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct CompactTurn { pub user: String, pub assistant: String }

pub trait Backend: Send + Sync {
    fn transcribe_zh(&self, _request:&serde_json::Value, _cancel:&AtomicBool)->Result<String,Failure> {
        Err(Failure::Reply("当前连接不支持中文转写。"))
    }
    fn voice(&self, _request: &serde_json::Value, _cancel: &AtomicBool) -> Result<VoiceWire, Failure> {
        Err(Failure::Reply("当前连接不支持语音回复。"))
    }
    fn invite(&self, _text: &str, _cancel: &AtomicBool) -> Option<String> { None }
    /// Admission is explicit per tested backend. A normal chat reply or a model label cannot opt itself in.
    fn accepts_desk_language(&self) -> bool { false }
    /// Old backends keep their classifier. No capability hint means no desk action.
    fn invite_with_desk_state(&self,text:&str,_desk_state:Option<&str>,cancel:&AtomicBool)->Option<String>{
        self.invite(text,cancel)
    }
    fn probe(&self, cancel: &AtomicBool) -> Result<ProbeMeta, Failure>;
    fn run(&self, req: &ChatRequest, cancel: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure>;
    fn run_image(&self, _req: &ChatRequest, _image: &SelectedPng, _cancel: &AtomicBool, _emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        Err(Failure::Reply("当前设备不支持图片，未发送图片。"))
    }
    fn decide_motion(&self, req: &ChatRequest, _system: &str, _schema: &serde_json::Value, cancel: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        self.run(req, cancel, emit)
    }
    fn compact(&self, prior_summary: &str, turns: &[CompactTurn], cancel: &AtomicBool) -> Result<String, Failure>;
}

pub fn estimate_tokens(text: &str) -> usize {
    if text.is_empty() { return 0; }
    let (mut cjk, mut ascii) = (0usize, 0usize);
    for ch in text.chars() {
        if ch.is_ascii() { ascii += 1; } else { cjk += 1; }
    }
    ((cjk * 3).div_ceil(2) + ascii.div_ceil(4)).max(1)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Connection {
    Local,
    Unknown,
    Connecting,
    Ready,
    Offline,
}

#[derive(Serialize)]
pub struct Snapshot {
    revision: u64,
    connection: Connection,
    image_input: bool,
    voice_clip: bool,
    mandarin_asr: bool,
    voice_turn: Option<u64>,
    readable_replies: Vec<usize>,
    busy: bool,
    messages: Vec<Message>,
    error: Option<String>,
    epoch: u64,
    summary: String,
    ctx_size: usize,
    occupancy_pct: u8,
    cached_tokens: usize,
    prompt_tokens: usize,
    compaction_count: u32,
    compaction_warning: Option<String>,
    memories: Vec<MemoryEntry>,
    world_state: WorldStateSnapshot,
    archived_count: usize,
}

struct Turn {
    user: String,
    assistant: String,
    reply_chars: usize,
    truncated: bool,
    completed: bool,
}

impl Turn {
    fn readable(&self)->bool {
        self.completed && !self.truncated && !self.assistant.trim().is_empty()
            && !self.assistant.starts_with("〔语音回复已播放")
    }
    fn ui_messages(&self) -> impl Iterator<Item = Message> + '_ {
        std::iter::once(Message { role: "user".into(), text: self.user.clone() }).chain(
            (!self.assistant.is_empty()).then(|| Message { role: "assistant".into(), text: self.assistant.clone() }),
        )
    }

    fn tokens(&self) -> usize {
        estimate_tokens(&self.user) + estimate_tokens(&self.assistant) + 6
    }

    fn to_stored(&self) -> StoredTurn {
        StoredTurn {
            user: self.user.clone(), assistant: self.assistant.clone(),
            reply_chars: self.reply_chars, truncated: self.truncated, completed: self.completed,
        }
    }

    fn from_stored(s: StoredTurn) -> Self {
        Self {
            user: s.user, assistant: s.assistant,
            reply_chars: s.reply_chars, truncated: s.truncated, completed: s.completed,
        }
    }
}

struct Session {
    draft: String,
    revision: u64,
    turns: VecDeque<Turn>,
    error: Option<String>,
    epoch: u64,
    summary: String,
    compaction_count: u32,
    compaction_warning: Option<String>,
    last_prompt_tokens: usize,
    last_cached_tokens: usize,
    memories: Vec<MemoryEntry>,
    next_memory_id: u64,
    last_memory_projection: Option<Vec<u64>>,
    memory_total_tokens: usize,
    world: WorldState,
    life_initialized: bool,
    restore_pending: bool,
    // A new renderer begins hidden/unready, even when restoring a bookmark.
    reading_visible: bool,
    autonomy: AutonomySession,
    pending_directive: Option<String>,
    pending_interactions: Vec<String>,
    pending_recall: Option<String>,
    reset_cache: bool,
    archived_count: usize,
}

impl Session {
    fn new(id: usize, store: &ChatStore, has_reading: bool) -> Self {
        let mut world = WorldState::new(if id == 1 { "q" } else { "mature" }, has_reading);
        world.life.stagger(id);
        let record = store.load_life(id);
        let life_initialized = record.is_some();
        if let Some(record) = record {
            world.restore_life(record, now_unix_secs());
        }
        let memories = store.load_memories(id);
        let next_memory_id = memories.iter().map(|m| m.id).max().unwrap_or(0) + 1;
        let memory_total_tokens = memories.iter().map(|m| estimate_tokens(&m.text) + 4).sum();
        let persisted = store.load_state(id).unwrap_or_default();
        world.epoch = persisted.epoch;
        let turns = persisted.turns.into_iter().filter(|t| t.completed).map(Turn::from_stored).collect();
        Self {
            draft: String::new(), revision: 0, turns, error: None, epoch: persisted.epoch,
            summary: persisted.summary, compaction_count: persisted.compaction_count, compaction_warning: None,
            last_prompt_tokens: persisted.last_prompt_tokens, last_cached_tokens: 0,
            memories, next_memory_id, last_memory_projection: None, memory_total_tokens, world, life_initialized, restore_pending: life_initialized,
            reading_visible: false,
            autonomy: AutonomySession::new(),
            pending_directive: None,
            pending_interactions: Vec::new(), pending_recall: None,
            reset_cache: false, archived_count: store.archived_count(id),
        }
    }

    fn sync_life(
        &mut self, store: &ChatStore, id: usize, clock: Clock,
        action: Option<(&str, &str, u64)>,
    ) -> Result<(), String> {
        let mut next = self.world.life.clone();
        if let Some((source, value, revision)) = action {
            if self.autonomy.desktop && source == "invite" {
                next.desktop_invite(value, revision, clock)?;
                self.autonomy.dwell();
            } else { next.act(source, value, revision, clock)?; }
        } else if self.restore_pending && next.needs_recovery(clock.now) && !clock.busy {
            if self.autonomy.desktop { next.recover_desktop(clock); } else { next.recover(clock); }
        } else {
            if self.autonomy.desktop { next.poll_desktop(clock); } else { next.poll(clock); }
        }
        self.commit_life(store, id, clock, next)
    }

    fn commit_life(&mut self, store: &ChatStore, id: usize, clock: Clock, next: Life) -> Result<(), String> {
        if self.life_initialized && next == self.world.life && !self.world.save_error {
            self.restore_pending = false;
            return Ok(());
        }
        let previous = std::mem::replace(&mut self.world.life, next);
        self.world.refresh_clock(Instant::now());
        if store.save_life(id, &self.world.life_record(clock.now)).is_err() {
            // A renderer must never get a completion receipt that could not
            // survive a restart. Preserve the last committed revision.
            self.world.life = previous;
            self.world.refresh_clock(Instant::now());
            if !self.world.save_error { self.revision += 1; }
            self.world.save_error = true;
            return Err("无法保存生活状态，保留上次进度。".into());
        }
        if self.life_initialized || previous != self.world.life || self.world.save_error {
            self.revision += 1;
        }
        self.life_initialized = true;
        self.restore_pending = false;
        self.world.save_error = false;
        Ok(())
    }

    fn resume_if_needed(&mut self, store: &ChatStore, id: usize, clock: Clock) -> Result<(), String> {
        if self.world.life.stroll_expired(clock.now)
            || (self.restore_pending && !clock.busy && self.world.life.needs_recovery(clock.now))
        {
            self.sync_life(store, id, clock, None)?;
        }
        Ok(())
    }

    fn to_persisted(&self) -> PersistedState {
        PersistedState {
            version: 1, epoch: self.epoch, summary: self.summary.clone(),
            compaction_count: self.compaction_count, last_prompt_tokens: self.last_prompt_tokens,
            turns: self.turns.iter().filter(|t| t.completed).map(Turn::to_stored).collect(),
        }
    }

    fn push(&mut self, user: String) {
        self.turns.push_back(Turn {
            user, assistant: String::new(),
            reply_chars: 0, truncated: false, completed: false,
        });
    }

    fn drop_unanswered_image(&mut self) {
        if self.turns.back().is_some_and(|t| !t.completed && t.assistant.is_empty()) {
            if let Some(turn) = self.turns.pop_back() {
                if self.draft.is_empty() {
                    self.draft = turn.user.strip_prefix("〔附图〕\n").unwrap_or(&turn.user).to_string();
                }
            }
        }
    }

    fn fixed_without_memory(&self, persona_tokens: usize, has_pending: bool) -> usize {
        persona_tokens
            + self.pending_directive.as_deref().map_or(0, estimate_tokens)
            + if has_pending {
                self.turns.back().map_or(0, Turn::tokens)
            } else {
                0
            }
    }

    // Project whole confirmed cards into at most a quarter of the text context.
    // Keep the current turn, persona, summary and output reserve ahead of cards.
    // Reuse the archive's lexical query tokens; ties retain established card order.
    fn memory_projection(
        &self,
        window: usize,
        persona_tokens: usize,
        has_pending: bool,
    ) -> (Vec<&MemoryEntry>, usize) {
        let available = window.saturating_sub(
            reply_reserve(window)
                + self.fixed_without_memory(persona_tokens, has_pending)
                + estimate_tokens(&self.summary)
                + 1,
        );
        let cap = available.min(window / 4);
        // Most personal profiles are small; no query parsing, lowercasing,
        // scoring, sorting or per-card token scan on that compatible path.
        if self.memory_total_tokens <= cap {
            return (self.memories.iter().collect(), self.memory_total_tokens);
        }
        let query = self
            .turns
            .back()
            .map(|t| t.user.strip_prefix("〔附图〕\n").unwrap_or(&t.user))
            .unwrap_or("");
        let tokens: Vec<_> = crate::chat_store::query_tokens(query)
            .into_iter()
            .filter(|t| t.chars().all(char::is_alphanumeric))
            .collect();
        if tokens.is_empty() {
            return (Vec::new(), 0);
        }
        // No explicit pin/importance field exists. For overflow profiles do not
        // substitute unrelated oldest cards merely to fill a token allowance.
        let mut ranked: Vec<_> = self
            .memories
            .iter()
            .enumerate()
            .filter_map(|(i, m)| {
                let hay = m.text.to_lowercase();
                let score = tokens.iter().filter(|t| hay.contains(t.as_str())).count();
                (score > 0).then(|| (i, score, estimate_tokens(&m.text) + 4))
            })
            .collect();
        ranked.sort_by_key(|(i, score, _)| (std::cmp::Reverse(*score), *i));
        let mut used = 0usize;
        let mut selected = Vec::new();
        for (i, _, cost) in ranked {
            if cost <= cap.saturating_sub(used) {
                used += cost;
                selected.push(i);
            }
        }
        selected.sort_unstable();
        (selected.into_iter().map(|i| &self.memories[i]).collect(), used)
    }

    fn estimated_tokens(&self, window: usize, persona_tokens: usize, has_pending: bool) -> usize {
        self.estimated_with_memory(
            persona_tokens,
            self.memory_projection(window, persona_tokens, has_pending).1,
        )
    }

    fn estimated_with_memory(&self, persona_tokens: usize, memory_cost: usize) -> usize {
        self.fixed_without_memory(persona_tokens, false)
            + memory_cost
            + estimate_tokens(&self.summary)
            + self.turns.iter().map(Turn::tokens).sum::<usize>()
    }

    fn compaction_budget(
        &self,
        window: usize,
        persona_tokens: usize,
        has_pending: bool,
    ) -> Result<CompactionBudget, Failure> {
        let fixed = self.fixed_without_memory(persona_tokens, has_pending)
            + self.memory_projection(window, persona_tokens, has_pending).1;
        CompactionBudget::compute(window, fixed, reply_reserve(window))
            .map_err(|_| Failure::Reply("当前输入与固定上下文超出模型窗口。"))
    }

    fn occupancy_pct(&self, ctx_size: usize, persona_tokens: usize) -> u8 {
        let pending = self.turns.back().is_some_and(|t| !t.completed);
        let (cards, cost) = self.memory_projection(ctx_size, persona_tokens, pending);
        let est = self.estimated_with_memory(persona_tokens, cost);
        let projected: Vec<_> = cards.iter().map(|m| m.id).collect();
        let est = if self.last_memory_projection.as_ref() == Some(&projected) {
            est.max(self.last_prompt_tokens)
        } else {
            est
        };
        ((est * 100) / ctx_size.max(1)).min(100) as u8
    }

    // Existing voice request carries full memory reference and has no text query.
    // Its separate transport contract stays unchanged.
    fn build_outbound(&self, ctx_size: usize, persona_tokens: usize, include_pending: bool) -> Vec<Message> {
        self.build_outbound_projected(
            ctx_size,
            persona_tokens,
            include_pending,
            self.memory_total_tokens,
        )
    }

    fn build_outbound_projected(
        &self,
        ctx_size: usize,
        persona_tokens: usize,
        include_pending: bool,
        memory_cost: usize,
    ) -> Vec<Message> {
        let mut iter = self.turns.iter().rev();
        let current = if include_pending { iter.next() } else { None };
        let base = persona_tokens + memory_cost + estimate_tokens(&self.summary);
        let dir_tokens = self.pending_directive.as_deref().map_or(0, estimate_tokens);
        let emergency_cap = ctx_size.saturating_sub(reply_reserve(ctx_size));
        let mut used = base + current.map_or(0, Turn::tokens) + dir_tokens;
        let mut kept: Vec<&Turn> = current.into_iter().collect();
        for turn in iter.filter(|t| t.completed) {
            let cost = turn.tokens();
            if used + cost > emergency_cap { break; }
            used += cost;
            kept.push(turn);
        }
        let total = kept.len();
        let mut out = Vec::new();
        for (idx, turn) in kept.into_iter().rev().enumerate() {
            let is_pending_turn = include_pending && idx + 1 == total;
            let text = match (is_pending_turn, self.pending_directive.as_deref()) {
                (true, Some(dir)) if !dir.is_empty() => format!("{dir}\n\n{}", turn.user),
                _ => turn.user.clone(),
            };
            out.push(Message { role: "user".into(), text });
            if !turn.assistant.is_empty() {
                out.push(Message { role: "assistant".into(), text: turn.assistant.clone() });
            }
        }
        out
    }

    fn plan_compaction(&self, keep_budget: usize, has_pending: bool) -> Option<(Vec<CompactTurn>, Vec<StoredTurn>, usize)> {
        let completed_end = if has_pending { self.turns.len().saturating_sub(1) } else { self.turns.len() };
        if completed_end == 0 { return None; }
        let (mut evict_count, mut used) = (completed_end, 0usize);
        for (index, turn) in self.turns.iter().take(completed_end).enumerate().rev().filter(|(_, t)| t.completed && !t.assistant.trim().is_empty()) {
            let cost = turn.tokens();
            if used + cost > keep_budget { break; }
            used += cost;
            evict_count = index;
        }
        if evict_count == 0 { return None; }
        let slice: Vec<&Turn> = self.turns.iter().take(evict_count).filter(|t| t.completed && !t.assistant.trim().is_empty()).collect();
        if slice.is_empty() { return None; }
        let compact = slice.iter().map(|t| CompactTurn { user: t.user.clone(), assistant: t.assistant.clone() }).collect();
        let stored = slice.iter().map(|t| t.to_stored()).collect();
        Some((compact, stored, evict_count))
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Probe,
    Send,
    Compact,
}

struct Active {
    owner: usize,
    kind: Kind,
    image: bool,
    voice_id: Option<u64>,
    cancel: Arc<AtomicBool>,
    phase: ActivityPhase,
    life_revision: u64,
    expires_at: Instant,
}

// Only the desktop supplies identity, lifetime and the original revision.
// A remote model can propose a target only, never mutate the local state.
struct PendingInvitation {
    owner: usize,
    revision: u64,
    expires_at: Instant,
    cancel: Arc<AtomicBool>,
}

impl PendingInvitation {
    fn belongs_to(&self, id: usize, token: &Arc<AtomicBool>) -> bool {
        self.owner == id && Arc::ptr_eq(&self.cancel, token)
    }
}

struct State {
    sessions: [Session; PET_COUNT],
    health: Connection,
    vision: bool,
    voice_cap: bool,
    mandarin_asr: bool,
    voice_serial: u64,
    voice_receipt: Option<voice::Receipt>,
    active: Option<Active>,
    invitation: Option<PendingInvitation>,
    autonomy_run: Option<AutonomyRun>,
    ctx_size: usize,
    persona_tokens: usize,
    last_chat_pet: Option<usize>,
}

impl State {
    fn cancel_invitation(&mut self) {
        if let Some(invite) = self.invitation.take() {
            invite.cancel.store(true, Ordering::Release);
        }
    }

    fn live(&self) -> Option<&Active> {
        self.active
            .as_ref()
            .filter(|run| !run.cancel.load(Ordering::Acquire))
    }

    fn apply_probe(&mut self, pm: ProbeMeta) -> Result<(), Failure> {
        self.ctx_size = pm.ctx_size.filter(|&v| v >= 512)
            .ok_or(Failure::Offline("未取得模型上下文窗口。"))?;
        if let Some(pt) = pm.persona_tokens.filter(|&v| v > 0) { self.persona_tokens = pt; }
        self.vision = pm.vision;
        self.voice_cap = pm.voice_clip;
        self.mandarin_asr = pm.mandarin_asr;
        Ok(())
    }

    fn connection(&self) -> Connection {
        match self.live() {
            Some(run) if run.kind == Kind::Probe || self.health != Connection::Ready => Connection::Connecting,
            _ => self.health,
        }
    }

    fn changed(&mut self, owner: usize, previous: Connection) {
        if self.connection() == previous {
            self.sessions[owner - 1].revision += 1;
        } else {
            for session in &mut self.sessions {
                session.revision += 1;
            }
        }
    }

    fn snapshot(&self, id: usize) -> Snapshot {
        let s = &self.sessions[id - 1];
        Snapshot {
            revision: s.revision,
            connection: self.connection(),
            image_input: id == 1 && self.connection() == Connection::Ready && self.vision,
            voice_clip: id == 1 && self.connection() == Connection::Ready && self.voice_cap,
            mandarin_asr: id == 1 && self.connection() == Connection::Ready && self.mandarin_asr,
            voice_turn: self.live().filter(|a|a.owner==id).and_then(|a|a.voice_id),
            busy: self.live().is_some_and(|run| run.owner == id && run.kind != Kind::Probe),
            messages: s.turns.iter().flat_map(Turn::ui_messages).collect(),
            readable_replies: if id==1 {
                let mut index=0; s.turns.iter().filter_map(|t|{index+=1;let at=index;
                    if !t.assistant.is_empty(){index+=1;}t.readable().then_some(at)}).collect()
            }else{Vec::new()},
            error: s.error.clone(),
            epoch: s.epoch,
            summary: s.summary.clone(),
            ctx_size: self.ctx_size,
            occupancy_pct: s.occupancy_pct(self.ctx_size, self.persona_tokens),
            cached_tokens: s.last_cached_tokens,
            prompt_tokens: s.last_prompt_tokens,
            compaction_count: s.compaction_count,
            compaction_warning: s.compaction_warning.clone(),
            memories: s.memories.clone(),
            world_state: s.world.snapshot(),
            archived_count: s.archived_count,
        }
    }
}

type Activity = Sender<(usize, ActivityPhase)>;
type LifeUpdate = Arc<dyn Fn(usize, LifeSnapshot) + Send + Sync>;

pub struct Chat {
    pub has_reading: bool,
    backend: Option<Arc<dyn Backend>>,
    store: ChatStore,
    state: Arc<Mutex<State>>,
    activity: Activity,
    on_life_update: LifeUpdate,
}

impl Chat {
    pub fn with_life_updates(mut self, callback: LifeUpdate) -> Self {
        self.on_life_update = callback;
        self
    }

    // Only --verify-life calls this against its isolated in-memory store. Pick
    // a reproducible daytime draw, then let the normal idle poll make the choice.
    pub fn verify_daytime_draw(&self, id: usize) -> Result<(usize, LifeSnapshot), String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let mut day = session.world.clock(false);
        day.hour = 14;
        day.can_stroll = Some(true);
        let mut idle = Life::new(day.now.saturating_sub(120));
        for seed in 1..=256 {
            idle.stagger(seed);
            let mut trial = idle.clone();
            trial.poll(day);
            if trial.posture() == "read" {
                session.world.life = idle;
                session.sync_life(&self.store, id, day, None)?;
                return Ok((seed, session.world.life_snapshot()));
            }
        }
        Err("验证时钟没有抽到阅读。".into())
    }

    pub fn new(
        backend: Option<Arc<dyn Backend>>,
        store: ChatStore,
        has_reading: bool,
        activity: Arc<dyn Fn(usize, ActivityPhase) + Send + Sync>,
    ) -> Self {
        let (sender, receiver) = mpsc::channel();
        if backend.is_some() {
            thread::spawn(move || {
                for (id, phase) in receiver {
                    let _ = catch_unwind(AssertUnwindSafe(|| activity(id, phase)));
                }
            });
        }
        let health = if backend.is_some() { Connection::Unknown } else { Connection::Local };
        let sessions = std::array::from_fn(|i| Session::new(i + 1, &store, has_reading));
        Self {
            backend,
            store,
            has_reading,
            activity: sender,
            on_life_update: Arc::new(|_, _| {}),
            state: Arc::new(Mutex::new(State {
                sessions, health, vision: false, voice_cap: false, mandarin_asr: false, voice_serial: 0, voice_receipt: None, active: None, invitation: None, autonomy_run: None,
                ctx_size: DEFAULT_CTX_SIZE, persona_tokens: DEFAULT_PERSONA_TOKENS, last_chat_pet: None,
            })),
        }
    }

    /// Resolve only an already-completed assistant bubble. Never read drafts or user posts.
    pub fn displayed_reply(&self,index:usize,expected:&str)->Result<String,String>{
        let state=self.state.lock().map_err(|_|"无法读取聊天。")?;
        if state.live().is_some(){return Err("请先结束当前回复。".into());}
        let mut i=0;
        for t in &state.sessions[0].turns {
            i+=1;
            if !t.assistant.is_empty(){
                if i==index && t.readable() && t.assistant==expected{return Ok(t.assistant.clone());}
                i+=1;
            }
        }
        Err("这条已显示回复已经改变，请重新选择。".into())
    }

    pub fn draft(&self, id: usize, text: Option<String>) -> Result<String, String> {
        let mut state = self.state.lock().map_err(|_| "无法读取草稿。")?;
        let session = state
            .sessions
            .get_mut(id.checked_sub(1).ok_or("无效的桌宠编号。")?)
            .ok_or("无效的桌宠编号。")?;
        if let Some(text) = text {
            if text.chars().take(MAX_INPUT + 1).count() > MAX_INPUT {
                return Err("草稿过长。".into());
            }
            session.draft = text;
            return Ok(String::new());
        }
        Ok(session.draft.clone())
    }

    fn with_world(&self, id: usize, f: impl FnOnce(&mut WorldState, Instant)) {
        let Ok(mut state) = self.state.lock() else { return; };
        if let Some(session) = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)) {
            f(&mut session.world, Instant::now());
            session.revision += 1;
        }
    }

    /// One atomic ledger result. A cooldown hit cannot renew a visual reflex or a chat revision.
    pub fn record_touch(&self, id: usize, touch_type: &str) -> Option<(bool,String)> {
        self.record_touch_if_life(id, touch_type, None)
    }

    /// A completed, delayed renderer-side body tap belongs to one observed life
    /// revision. Other explicit contact paths may retain the original contract.
    pub fn record_touch_if_life(&self, id: usize, touch_type: &str, revision: Option<u64>) -> Option<(bool,String)> {
        let mut state=self.state.lock().ok()?;
        let session=state.sessions.get_mut(id.checked_sub(1)?)?;
        let world=&mut session.world;
        if revision.is_some_and(|expected| world.life.revision()!=expected) {
            return Some((false,world.mood.clone()));
        }
        let now=Instant::now();
        world.refresh_clock(now);
        let accepted=world.record_touch(touch_type,now);
        if accepted {
            world.life.cancel_private_tail();
            session.autonomy.watched_tail=None;
            world.save_error=self.store.save_life(id,&world.life_record(now_unix_secs())).is_err();
            session.revision+=1;
        }
        Some((accepted,world.mood.clone()))
    }

    pub fn life_snapshot(&self, id: usize) -> LifeSnapshot {
        self.poll_life(id, None)
    }

    // A temporary call sees current facts but never consumes interactions,
    // memory, text turns or a pending decision from another channel.
    pub fn voice_context(&self, id: usize) -> Option<String> {
        let mut state = self.state.lock().ok()?;
        if state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send) {
            return None;
        }
        if !(1..=state.sessions.len()).contains(&id) { return None; }
        state.begin_foreground_turn(id);
        let session = &mut state.sessions[id - 1];
        session.resume_if_needed(&self.store, id, session.world.clock(false)).ok()?;
        let world = &session.world;
        Some(world.compile_turn_directive(None, &[]))
    }

    pub fn life_snapshot_with_stroll(&self, id: usize, allowed: bool) -> LifeSnapshot {
        self.poll_life(id, Some(allowed))
    }

    /// The real-motion renderer opts into reading receipts with visibility.
    /// Legacy fixed-pose renderers use life_snapshot instead.
    pub fn reading_poll(&self, id: usize, visible: bool) -> Result<LifeSnapshot, String> {
        self.poll_reading(id, visible, None)
    }

    pub fn desktop_poll(&self, id: usize, visible: bool, allow_stroll: bool) -> Result<LifeSnapshot, String> {
        self.poll_reading(id, visible, Some(allow_stroll && visible))
    }

    fn poll_reading(&self, id: usize, visible: bool, can_stroll: Option<bool>) -> Result<LifeSnapshot, String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let busy = state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send);
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let mut clock = session.world.clock(busy);
        clock.can_stroll = can_stroll;
        session.reading_visible = false;
        let mut next = session.world.life.clone();
        if session.restore_pending && next.needs_recovery(clock.now) {
            if session.autonomy.desktop { next.recover_desktop(clock); } else { next.recover(clock); }
        }
        if session.autonomy.desktop { next.reading_poll_desktop(visible, clock); } else { next.reading_poll(visible, clock); }
        session.commit_life(&self.store, id, clock, next)?;
        session.reading_visible = visible && clock.can_read;
        Ok(session.world.life_snapshot())
    }

    pub fn reading_action(&self, id: usize, action: &ReadingAction, revision: u64) -> Result<LifeSnapshot, String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let busy = state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send);
        if matches!(action, ReadingAction::Select { .. } | ReadingAction::Interrupt) {
            state.cancel_autonomy_run(Some(id));
        }
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let clock = session.world.clock(busy);
        if !session.reading_visible && !matches!(action, ReadingAction::GiftBook { .. } | ReadingAction::Interrupt) {
            return Err("阅读画面尚未就绪。".into());
        }
        session.resume_if_needed(&self.store, id, clock)?;
        let mut next = session.world.life.clone();
        next.reading_action(action, revision, clock)?;
        session.commit_life(&self.store, id, clock, next)?;
        Ok(session.world.life_snapshot())
    }

    pub fn reading_catalog(&self, id: usize) -> Option<Vec<BookInfo>> {
        let state = self.state.lock().ok()?;
        Some(state.sessions.get(id.checked_sub(1)?)?.world.life.reading_catalog())
    }

    pub fn reading_unit(&self, id: usize) -> Option<ReadingUnit> {
        let state = self.state.lock().ok()?;
        state.sessions.get(id.checked_sub(1)?)?.world.life.reading_unit()
    }

    pub fn read_evidence(&self, id: usize) -> Option<Vec<ReadingUnit>> {
        let state = self.state.lock().ok()?;
        Some(state.sessions.get(id.checked_sub(1)?)?.world.life.read_evidence())
    }

    pub fn world_context(&self, id: usize) -> Option<(crate::world_state::WorldStateSnapshot, Option<String>)> {
        let state = self.state.lock().ok()?;
        let world = &state.sessions.get(id.checked_sub(1)?)?.world;
        Some((world.snapshot(), world.life.reading_evidence_prompt()))
    }

    fn poll_life(&self, id: usize, can_stroll: Option<bool>) -> LifeSnapshot {
        let Ok(mut state) = self.state.lock() else { return Life::new(0).snapshot(); };
        let busy = state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send);
        let Some(session) = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)) else {
            return Life::new(0).snapshot();
        };
        let mut clock = session.world.clock(busy);
        clock.can_stroll = can_stroll;
        let _ = session.sync_life(&self.store, id, clock, None);
        session.world.life_snapshot()
    }

    // Native frame ticks may only move the window for an already committed
    // walking step. A position update must never advance or persist life.
    pub fn stride_allowed(&self, id: usize, revision: u64) -> bool {
        let Ok(state) = self.state.lock() else {
            return false;
        };
        let Some(session) = id.checked_sub(1).and_then(|i| state.sessions.get(i)) else {
            return false;
        };
        !session.restore_pending && session.world.life.stride_allowed(revision, now_unix_secs())
    }

    pub fn life_action(&self, id: usize, source: &str, value: &str, revision: u64) -> Result<LifeSnapshot, String> {
        self.renderer_action(id, source, value, revision, false)
    }

    pub fn renderer_action(&self, id: usize, source: &str, value: &str, revision: u64, can_put_book: bool) -> Result<LifeSnapshot, String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let busy = state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send);
        if matches!(source, "menu" | "invite" | "cancel") {
            state.cancel_autonomy_run(Some(id));
        }
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let mut clock = session.world.clock(busy);
        clock.can_put_book = can_put_book;
        session.resume_if_needed(&self.store, id, clock)?;
        session.sync_life(&self.store, id, clock, Some((source, value, revision)))?;
        if matches!(source, "menu" | "invite" | "cancel") {
            session.autonomy.dwell();
        }
        Ok(session.world.life_snapshot())
    }

    pub fn set_form(&self, id: usize, form: &str) {
        let Ok(mut state) = self.state.lock() else { return; };
        state.cancel_autonomy_run(Some(id));
        if let Some(session) = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)) {
            let previous_form = session.world.body.form.clone();
            let previous_revision = session.world.life.revision();
            session.world.set_form(form);
            if session.world.body.form != previous_form {
                session.reading_visible = false;
            }
            if session.world.life.revision() != previous_revision {
                session.world.save_error = self.store.save_life(id, &session.world.life_record(now_unix_secs())).is_err();
            }
            session.revision += 1;
        }
    }

    pub fn set_autonomy(&self, id: usize, mode: &str) {
        self.with_world(id, |w, now| {
            if w.body.autonomy_mode != mode {
                w.refresh_clock(now);
                w.set_autonomy(mode);
                w.save_error = self.store.save_life(id, &w.life_record(now_unix_secs())).is_err();
            }
        });
    }

    pub fn memory_action(
        &self,
        id: usize,
        action: &str,
        text: &str,
        mem_id: Option<u64>,
    ) -> Result<Snapshot, String> {
        self.memory_action_checked(id,action,text,mem_id,None)
    }

    // A user's explicit correction preserves the card identity. Compare the
    // original text within the same state lock; unrelated chat revisions do not
    // invalidate a local edit and stale edits cannot overwrite a changed card.
    pub fn memory_edit(&self,id:usize,mem_id:u64,expected:&str,text:&str)->Result<Snapshot,String>{
        self.memory_action_checked(id,"edit",text,Some(mem_id),Some(expected))
    }

    fn memory_action_checked(&self,id:usize,action:&str,text:&str,mem_id:Option<u64>,expected:Option<&str>)->Result<Snapshot,String>{
        if !(1..=PET_COUNT).contains(&id) {
            return Err("无效的桌宠编号。".into());
        }
        let mut state = self.state.lock().map_err(|_| "无法读取记忆状态。")?;
        let s = &mut state.sessions[id - 1];
        // Publish the bounded selection only after its atomic write succeeds.
        // Failed edits must not change either the open bubble or the next prompt.
        let mut cards = s.memories.clone();
        match action {
            "add" => {
                let clean = text.trim();
                if clean.is_empty() || clean.chars().count() > MAX_MEMORY_CHARS {
                    return Err("记忆内容须在 1 到 256 字之间。".into());
                }
                if cards.len() >= MAX_MEMORIES {
                    return Err("最多可保存 30 条长期记忆。".into());
                }
                cards.push(MemoryEntry {
                    id: s.next_memory_id,
                    text: clean.to_owned(),
                    created_at: now_unix_secs(),
                });
            }
            "edit" => {
                let clean=text.trim();
                if clean.is_empty()||clean.chars().count()>MAX_MEMORY_CHARS{return Err("记忆内容须在 1 到 256 字之间。".into());}
                let target=mem_id.ok_or("缺少记忆编号。")?;
                let card=cards.iter_mut().find(|m|m.id==target).ok_or("这张记忆卡已不存在。")?;
                if expected!=Some(card.text.as_str()){return Err("记忆卡已修改，请取消后重新打开。".into());}
                card.text=clean.to_owned();
            }
            "delete" => {
                let target = mem_id.ok_or("缺少记忆编号。")?;
                cards.retain(|m| m.id != target);
            }
            "clear" => cards.clear(),
            _ => return Err("未知的记忆动作。".into()),
        }
        if cards != s.memories {
            self.store.save_memories(id, &cards).map_err(|_| "无法保存记忆卡，仍保留上次内容。")?;
            s.memory_total_tokens = cards.iter().map(|m| estimate_tokens(&m.text) + 4).sum();
            s.memories = cards;
            s.last_prompt_tokens = 0;
            s.last_cached_tokens = 0;
            if action == "add" { s.next_memory_id += 1; } else { s.reset_cache = true; }
            s.revision += 1;
        }
        Ok(state.snapshot(id))
    }

    pub fn action(&self, id: usize, action: &str, text: &str) -> Result<Snapshot, String> {
        self.action_with_image(id, action, text, None)
    }

    pub fn send_image(&self, id: usize, text: &str, image: SelectedPng) -> Result<Snapshot, String> {
        if id != 1 { return Err("图片只用于当前个人会话。".into()); }
        self.action_with_image(id, "send", text, Some(image))
    }

    fn action_with_image(&self, id: usize, action: &str, text: &str, image: Option<SelectedPng>) -> Result<Snapshot, String> {
        if !(1..=PET_COUNT).contains(&id) {
            return Err("无效的桌宠编号。".into());
        }
        let mut state = self.state.lock().map_err(|_| "无法读取聊天状态。")?;
        state.expire_voice();
        let before = state.connection();

        if action == "clear" {
            // Keep the same session lock until active workers are cancelled. A failed
            // clear is not a new conversation: keep its draft, progress and history.
            self.store.clear_session(id).map_err(|_| "未能完整清空本地对话，请解除文件占用或检查写入权限后重试。")?;
        }
        if matches!(action, "stop" | "clear") && id == 1 { state.cancel_voice_run(); }
        if image.is_some() && (before != Connection::Ready || !state.vision) {
            return Err("当前连接不支持图片。图片未发送，可移除后只发文字。".into());
        }
        if matches!(action, "state" | "send") {
            let busy = state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send);
            let session = &mut state.sessions[id - 1];
            let _ = session.resume_if_needed(&self.store, id, session.world.clock(busy));
        }
        match action {
            "state" => return Ok(state.snapshot(id)),
            "stop" | "clear" => {
                if state.invitation.as_ref().is_some_and(|i| i.owner == id) {
                    state.cancel_invitation();
                }
                let mut changed = false;
                let cancel_image = state.live().is_some_and(|r| r.owner == id && r.image);
                let cancel_send = state.live().is_some_and(|r| r.owner == id && r.kind == Kind::Send);
                if let Some(run) = state.live().filter(|run| run.owner == id) {
                    run.cancel.store(true, Ordering::Release);
                    if run.phase != ActivityPhase::Idle {
                        let _ = self.activity.send((id, ActivityPhase::Idle));
                    }
                    changed = true;
                }
                let s = &mut state.sessions[id - 1];
                if cancel_image { s.drop_unanswered_image(); }
                if cancel_send { s.reset_cache = true; }
                changed |= s.error.take().is_some();
                s.pending_directive = None;
                s.pending_interactions.clear();
                s.pending_recall = None;
                if action == "clear" {
                    changed |= !s.draft.is_empty() || !s.turns.is_empty() || !s.summary.is_empty()
                        || s.archived_count != 0 || s.compaction_count != 0;
                    s.draft.clear();
                    s.turns.clear();
                    s.summary.clear();
                    s.compaction_warning = None;
                    s.last_prompt_tokens = 0;
                    s.last_cached_tokens = 0;
                    s.reset_cache = true;
                    s.epoch += 1;
                    s.world.epoch = s.epoch;
                    s.world.consume_interactions();
                    s.archived_count = 0;
                    s.compaction_count = 0;
                }
                if changed {
                    state.changed(id, before);
                }
                return Ok(state.snapshot(id));
            }
            "probe" if self.backend.is_none() || state.active.is_some() => {
                return Ok(state.snapshot(id));
            }
            "compact" if self.backend.is_none() => {
                return Ok(state.snapshot(id));
            }
            "probe" | "send" | "compact" => {}
            _ => return Err("未知的聊天动作。".into()),
        }

        let kind = match action {
            "probe" => Kind::Probe,
            "compact" => Kind::Compact,
            _ => Kind::Send,
        };
        if state.active.is_some() {
            return Err("Jetson 正在处理另一项请求，请稍后重试。".into());
        }
        if kind != Kind::Send { state.cancel_autonomy_run(None); }

        if kind == Kind::Send {
            let trimmed = text.trim();
            if trimmed.is_empty() || trimmed.chars().take(MAX_INPUT + 1).count() > MAX_INPUT {
                return Err("请输入 1 到 4000 字。".into());
            }
            state.begin_foreground_turn(id);
            let needs_recall = ["之前", "上次", "还记得", "记得吗", "前几天"]
                .iter()
                .any(|kw| trimmed.contains(kw));
            let recalled = needs_recall
                .then(|| self.store.recall(id, trimmed, 3, 1800))
                .flatten();
            let s = &mut state.sessions[id - 1];
            let now = Instant::now();
            s.world.refresh_clock(now);
            let directive = s.world.compile_directive(recalled.as_deref());
            s.pending_recall = recalled;
            s.pending_directive = (!directive.is_empty()).then_some(directive);
            s.pending_interactions = std::mem::take(&mut s.world.interactions);
            s.push(if image.is_some() { format!("〔附图〕\n{trimmed}") } else { trimmed.into() });
            s.draft.clear();
        }
        state.sessions[id - 1].error = None;

        let Some(backend) = self.backend.clone() else {
            state.changed(id, before);
            return Ok(state.snapshot(id));
        };

        let switched_pet = kind == Kind::Send && state.last_chat_pet.is_some_and(|prev| prev != id);
        if switched_pet {
            state.sessions[id - 1].reset_cache = true;
        }
        if kind == Kind::Send {
            state.last_chat_pet = Some(id);
        }

        // Foreground chat always wins the device. Never queue an old proposal
        // behind a new turn, even when the next request is for another pet.
        state.cancel_invitation();
        let cancel = Arc::new(AtomicBool::new(false));
        let initial_phase = if kind == Kind::Send {
            let _ = self.activity.send((id, ActivityPhase::Thinking));
            ActivityPhase::Thinking
        } else {
            ActivityPhase::Idle
        };
        state.active = Some(Active {
            owner: id,
            kind,
            image: image.is_some(),
            voice_id: None,
            cancel: Arc::clone(&cancel),
            phase: initial_phase,
            life_revision: state.sessions[id - 1].world.life.revision(),
            expires_at: Instant::now() + std::time::Duration::from_secs(30),
        });
        state.changed(id, before);
        let snapshot = state.snapshot(id);
        drop(state);

        let worker = Worker {
            state: Arc::clone(&self.state),
            store: self.store.clone(),
            cancel,
            activity: self.activity.clone(),
            on_life_update: self.on_life_update.clone(),
        };
        let task = worker.clone();
        if thread::Builder::new()
            .name("aqua-chat".into())
            .spawn(move || task.run(id, kind, backend, image))
            .is_err()
        {
            worker.finish_error("无法启动 Jetson 聊天。");
            return self.action(id, "state", "");
        }
        Ok(snapshot)
    }
}

#[derive(Clone)]
struct Worker {
    state: Arc<Mutex<State>>,
    store: ChatStore,
    cancel: Arc<AtomicBool>,
    activity: Activity,
    on_life_update: LifeUpdate,
}

impl Worker {
    fn is_live(&self) -> bool {
        !self.cancel.load(Ordering::Acquire)
    }

    fn run_compaction_pass(&self, id: usize, backend: &Arc<dyn Backend>, budget: CompactionBudget, has_pending: bool) -> Result<bool, Failure> {
        let (epoch, revision, prior_summary, compact_turns, stored_turns, evict_count) = {
            let state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
            let s = &state.sessions[id - 1];
            let Some((ct, st, ec)) = s.plan_compaction(budget.install_history_cap / 2, has_pending) else {
                return Ok(false);
            };
            (s.epoch, s.revision, s.summary.clone(), ct, st, ec)
        };
        let new_summary = backend.compact(&prior_summary, &compact_turns, &self.cancel)?;
        if !self.is_live() {
            return Ok(false);
        }
        let mut state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
        if !state.live().is_some_and(|r| Arc::ptr_eq(&self.cancel, &r.cancel)) {
            return Ok(false);
        }
        let s = &mut state.sessions[id - 1];
        if s.epoch != epoch || s.revision != revision {
            return Ok(false);
        }
        let completed_end = s.turns.len().saturating_sub(usize::from(has_pending));
        let retained_tokens = s.turns.iter().take(completed_end).skip(evict_count)
            .filter(|t| t.completed).map(Turn::tokens).sum::<usize>();
        if new_summary.trim().is_empty() || estimate_tokens(&new_summary) + retained_tokens > budget.install_history_cap {
            return Err(Failure::Reply("压缩摘要超出安装预算，保留原始对话。"));
        }
        let retain = |index: usize, turn: &Turn| index >= evict_count || !turn.completed || turn.assistant.trim().is_empty();
        let mut persisted = s.to_persisted();
        persisted.turns = s.turns.iter().enumerate()
            .filter(|(index, turn)| turn.completed && retain(*index, turn))
            .map(|(_, turn)| turn.to_stored()).collect();
        persisted.summary = new_summary.clone();
        persisted.epoch += 1;
        persisted.compaction_count += 1;
        persisted.last_prompt_tokens = 0;
        // Install only after durable source archive and replacement state.
        self.store.install_compaction(id, epoch, &stored_turns, &persisted)
            .map_err(|_| Failure::Offline("无法保存压缩状态。"))?;
        let mut index = 0;
        s.turns.retain(|turn| {
            let keep = retain(index, turn);
            index += 1;
            keep
        });
        s.archived_count += stored_turns.len();
        s.summary = new_summary;
        s.epoch += 1;
        s.world.epoch = s.epoch;
        s.compaction_count += 1;
        s.last_prompt_tokens = 0;
        s.compaction_warning = None;
        s.reset_cache = true;
        Ok(true)
    }

    fn maybe_compact(&self, id: usize, kind: Kind, backend: &Arc<dyn Backend>) -> Result<(), Failure> {
        let has_pending = kind == Kind::Send;
        let (budget, est) = {
            let state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
            let s = &state.sessions[id - 1];
            (s.compaction_budget(state.ctx_size, state.persona_tokens, has_pending)?,
                s.estimated_tokens(state.ctx_size, state.persona_tokens, has_pending) + reply_reserve(state.ctx_size))
        };
        // Plain dialogue has no tool/vision blocks eligible for L1 pruning.
        if kind != Kind::Compact && !budget.should_compact(est) { return Ok(()); }
        self.run_compaction_pass(id, backend, budget, has_pending)?;
        Ok(())
    }

    fn run(&self, id: usize, kind: Kind, backend: Arc<dyn Backend>, image: Option<SelectedPng>) {
        let outcome = catch_unwind(AssertUnwindSafe(|| -> Result<(Option<ProbeMeta>, Option<ChatDoneMeta>), Failure> {
            if !self.is_live() {
                return Ok((None, None));
            }
            // A new host may send before its first explicit status probe.
            let needs_probe = kind != Kind::Probe && self.state.lock()
                .map_err(|_| Failure::Offline("状态锁定失败。"))?.health != Connection::Ready;
            if needs_probe {
                let pm = backend.probe(&self.cancel)?;
                if !self.is_live() { return Ok((None, None)); }
                let mut state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
                state.apply_probe(pm)?;
            }
            match kind {
                Kind::Probe => Ok((Some(backend.probe(&self.cancel)?), None)),
                Kind::Compact => {
                    self.maybe_compact(id, Kind::Compact, &backend)?;
                    Ok((None, None))
                }
                Kind::Send => {
                    let compact_err = self.maybe_compact(id, Kind::Send, &backend).is_err();
                    if !self.is_live() {
                        return Ok((None, None));
                    }
                    let req = {
                        let mut state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
                        let ctx_size = state.ctx_size;
                        let persona = state.persona_tokens;
                        let s = &mut state.sessions[id - 1];
                        // Compaction may have taken long enough for an acknowledged
                        // movement. Capture scene and position together at dispatch,
                        // but keep touches received after Send for the next turn.
                        s.world.refresh_clock(Instant::now());
                        let mut directive=s.world.compile_turn_directive(s.pending_recall.as_deref(),&s.pending_interactions);
                        if let Some(desk)=s.desk_directive(backend.accepts_desk_language()){directive=directive.replace("</runtime_directive>",&format!("{desk}\n</runtime_directive>"));}
                        s.pending_directive=Some(directive);
                        let reserve = reply_reserve(ctx_size);
                        let (cards, memory_cost) = s.memory_projection(ctx_size, persona, true);
                        let chosen: Vec<u64> = cards.iter().map(|m| m.id).collect();
                        let memories = cards.iter().map(|m| m.text.clone()).collect();
                        if s.fixed_without_memory(persona, true) + memory_cost + estimate_tokens(&s.summary) + reserve >= ctx_size {
                            return Err(Failure::Reply("当前输入、摘要与固定上下文超出模型窗口。"));
                        }
                        if compact_err && s.estimated_with_memory(persona, memory_cost) + reserve >= ctx_size {
                            s.compaction_warning = Some("自动压缩失败，本次发送已临时裁剪最早历史。".into());
                        }
                        let projection_changed = s.last_memory_projection.as_ref().is_some_and(|old| old != &chosen)
                            || (s.last_memory_projection.is_none() && chosen.len() != s.memories.len());
                        s.last_memory_projection = Some(chosen);
                        let reset_cache = std::mem::take(&mut s.reset_cache) || projection_changed;
                        // Never reuse a media turn's visual KV for a subsequent text or another pet.
                        if image.is_some() { s.reset_cache = true; }
                        ChatRequest {
                            messages: s.build_outbound_projected(ctx_size, persona, true, memory_cost),
                            scene: s.world.scene().as_str().to_owned(),
                            summary: (!s.summary.is_empty()).then(|| s.summary.clone()),
                            memories,
                            max_tokens: reserve,
                            reset_cache,
                        }
                    };
                    let done = if let Some(png) = &image {
                        let mut done = backend.run_image(&req, png, &self.cancel, &mut |delta| self.emit(delta))?;
                        done.life_invites = false;
                        done
                    } else {
                        backend.run(&req, &self.cancel, &mut |delta| self.emit(delta))?
                    };
                    Ok((None, Some(done)))
                }
            }
        }))
        .unwrap_or_else(|_| Err("Jetson 聊天发生异常。".into()));
        self.finish(outcome);
        // The completed reply is already durable and the device slot released.
        // Only a cooperating relay opts in. Failure here cannot undo chat.
        if kind == Kind::Send {
            self.resolve_invitation(id, &*backend);
        }
    }

    fn resolve_invitation(&self, id: usize, backend: &dyn Backend) {
        let text = {
            let Ok(mut state) = self.state.lock() else { return; };
            let Some(invite) = state.invitation.as_ref() else { return; };
            if !invite.belongs_to(id, &self.cancel) || !self.is_live() { return; }
            let session=&mut state.sessions[id-1];
            let Some(turn)=session.turns.back() else{return;};
            let text=turn.user.clone();
            let desk = if backend.accepts_desk_language() { session.desk_classify_snapshot() } else { None };
            (text, desk)
        };
        let (text,desk_before)=text;
        let target = catch_unwind(AssertUnwindSafe(|| backend.invite_with_desk_state(&text,desk_before.map(|d|d.state),&self.cancel)))
            .ok().flatten();
        let snapshot = {
            let Ok(mut state) = self.state.lock() else { return; };
            if !state.invitation.as_ref().is_some_and(|i| i.belongs_to(id, &self.cancel)) { return; }
            let Some(invite) = state.invitation.take() else { return; };
            let Some(target) = target else { return; };
            if !self.is_live() || Instant::now() >= invite.expires_at { return; }
            let s = &mut state.sessions[id - 1];
            if s.world.life.revision()!=invite.revision{return;}
            match target.as_str(){
                "desk_start"|"desk_stop"=>{
                    let required=if target=="desk_start"{"ready"}else{"active"};
                    let Some(before)=desk_before.filter(|d|d.state==required) else{return;};
                    if s.desk_classify_snapshot()!=Some(before){return;}
                    let action=if target=="desk_start"{crate::desk_lease::Action::Invite}else{crate::desk_lease::Action::Stop};
                    let _=s.request_desk(action);
                }
                _=>{
                    let clock=s.world.clock(false);
                    if s.sync_life(&self.store,id,clock,Some(("invite",&target,invite.revision))).is_err(){return;}
                }
            }
            s.world.life_snapshot()
        };
        (self.on_life_update)(id, snapshot);
    }

    fn emit(&self, delta: &str) {
        if delta.is_empty() {
            return;
        }
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let before = state.connection();
        let Some(active) = state
            .live()
            .filter(|run| run.kind == Kind::Send && Arc::ptr_eq(&self.cancel, &run.cancel))
        else {
            return;
        };
        let id = active.owner;
        let was_speaking = active.phase == ActivityPhase::Speaking;
        let Some(turn) = state.sessions[id - 1].turns.back_mut() else {
            return;
        };
        let room = MAX_REPLY - turn.reply_chars;
        let mut chars = delta.chars();
        for ch in chars.by_ref().take(room) {
            turn.assistant.push(ch);
            turn.reply_chars += 1;
        }
        turn.truncated |= chars.next().is_some();
        if room == 0 {
            return;
        }
        state.health = Connection::Ready;
        if !was_speaking {
            if let Some(active) = &mut state.active {
                active.phase = ActivityPhase::Speaking;
            }
            let _ = self.activity.send((id, ActivityPhase::Speaking));
        }
        state.changed(id, before);
    }

    fn finish_error(&self, msg: &'static str) {
        self.finish(Err(Failure::Offline(msg)));
    }

    fn finish(&self, result: Result<(Option<ProbeMeta>, Option<ChatDoneMeta>), Failure>) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let before = state.connection();
        if !state
            .active
            .as_ref()
            .is_some_and(|run| Arc::ptr_eq(&self.cancel, &run.cancel))
        {
            return;
        }
        let Some(active) = state.active.take() else {
            return;
        };
        if active.cancel.load(Ordering::Acquire) {
            return;
        }
        let id = active.owner;
        if active.phase != ActivityPhase::Idle {
            let _ = self.activity.send((id, ActivityPhase::Idle));
        }

        let error = match result {
            Ok((probe_meta, done_meta)) => {
                state.health = Connection::Ready;
                if let Some(pm) = probe_meta {
                    if state.apply_probe(pm).is_err() { state.health = Connection::Offline; }
                }
                let s = &mut state.sessions[id - 1];
                if active.kind == Kind::Send {
                    s.pending_directive = None;
                    s.pending_recall = None;
                }
                let supports_invites = done_meta.as_ref().is_some_and(|dm| dm.life_invites);
                if let Some(dm) = done_meta {
                    if let Some(pt) = dm.prompt_tokens { s.last_prompt_tokens = pt; }
                    if let Some(ct) = dm.cached_tokens { s.last_cached_tokens = ct; }
                }
                let mut err = None;
                if active.kind == Kind::Send {
                    if let Some(turn) = s.turns.back_mut() {
                        if turn.truncated { err = Some("回复过长，已保留前 12000 字。".into()); }
                        else if turn.assistant.trim().is_empty() { err = Some("Jetson 未返回回复正文。".into()); }
                        else { turn.completed = true; }
                    }
                    let _ = self.store.save_state(id, &s.to_persisted());
                    if supports_invites && err.is_none()
                        && s.turns.back().is_some_and(|turn| turn.completed)
                        && s.world.life.revision() == active.life_revision
                        && Instant::now() < active.expires_at
                    {
                        state.invitation = Some(PendingInvitation {
                            owner: id, revision: active.life_revision,
                            expires_at: active.expires_at, cancel: active.cancel.clone(),
                        });
                    }
                }
                err
            }
            Err(Failure::Offline(message)) => { state.health = Connection::Offline; Some(message.to_owned()) }
            Err(Failure::Reply(message)) => { state.health = Connection::Ready; Some(message.to_owned()) }
        };
        let s = &mut state.sessions[id - 1];
        if active.kind == Kind::Send && error.is_some() { s.reset_cache = true; }
        if active.image && error.is_some() { s.drop_unanswered_image(); }
        s.error = error;
        if active.kind == Kind::Send {
            s.pending_directive = None;
            s.pending_interactions.clear();
            s.pending_recall = None;
        }
        state.changed(id, before);
    }
}

#[cfg(test)]
#[path = "chat_invite_tests.rs"]
mod invite_tests;

#[cfg(test)]
#[path = "chat_tests.rs"]
mod tests;
