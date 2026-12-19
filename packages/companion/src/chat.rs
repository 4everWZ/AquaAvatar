use super::{
    chat_store::{now_unix_secs, ChatStore, MemoryEntry, PersistedState, StoredTurn, MAX_MEMORIES},
    life::{Clock, Life, LifeSnapshot},
    world_state::{WorldState, WorldStateSnapshot},
};
use serde::Serialize;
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
const MAX_TURNS: usize = 100;
const MAX_MEMORY_CHARS: usize = 256;
const DEFAULT_CTX_SIZE: usize = 32_768;
const DEFAULT_PERSONA_TOKENS: usize = 120;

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
pub struct ProbeMeta { pub ctx_size: Option<usize>, pub persona_tokens: Option<usize> }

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
    fn invite(&self, _text: &str, _cancel: &AtomicBool) -> Option<String> { None }
    fn probe(&self, cancel: &AtomicBool) -> Result<ProbeMeta, Failure>;
    fn run(&self, req: &ChatRequest, cancel: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure>;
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
    world: WorldState,
    life_initialized: bool,
    restore_pending: bool,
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
        let persisted = store.load_state(id).unwrap_or_default();
        world.epoch = persisted.epoch;
        let turns = persisted.turns.into_iter().filter(|t| t.completed).map(Turn::from_stored).collect();
        Self {
            draft: String::new(), revision: 0, turns, error: None, epoch: persisted.epoch,
            summary: persisted.summary, compaction_count: persisted.compaction_count, compaction_warning: None,
            last_prompt_tokens: persisted.last_prompt_tokens, last_cached_tokens: 0,
            memories, next_memory_id, world, life_initialized, restore_pending: life_initialized,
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
            next.act(source, value, revision, clock)?;
        } else if self.restore_pending && next.needs_recovery(clock.now) && !clock.busy {
            next.recover(clock);
        } else {
            next.poll(clock);
        }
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
        if self.turns.len() == MAX_TURNS { self.turns.pop_front(); }
        self.turns.push_back(Turn {
            user, assistant: String::new(),
            reply_chars: 0, truncated: false, completed: false,
        });
    }

    fn estimated_tokens(&self, persona_tokens: usize) -> usize {
        let mem: usize = self.memories.iter().map(|m| estimate_tokens(&m.text) + 4).sum();
        let sum = estimate_tokens(&self.summary);
        let turns: usize = self.turns.iter().map(Turn::tokens).sum();
        let dir = self.pending_directive.as_deref().map_or(0, estimate_tokens);
        persona_tokens + mem + sum + turns + dir
    }

    fn occupancy_pct(&self, ctx_size: usize, persona_tokens: usize) -> u8 {
        let est = self.estimated_tokens(persona_tokens).max(self.last_prompt_tokens);
        ((est * 100) / ctx_size.max(1)).min(100) as u8
    }

    fn build_outbound(&self, ctx_size: usize, persona_tokens: usize, include_pending: bool) -> Vec<Message> {
        let mut iter = self.turns.iter().rev();
        let current = if include_pending { iter.next() } else { None };
        let base = persona_tokens
            + self.memories.iter().map(|m| estimate_tokens(&m.text) + 4).sum::<usize>()
            + estimate_tokens(&self.summary);
        let dir_tokens = self.pending_directive.as_deref().map_or(0, estimate_tokens);
        let emergency_cap = (ctx_size * 95) / 100;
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

    fn plan_compaction(&self, keep_budget: usize, min_keep: usize, has_pending: bool) -> Option<(Vec<CompactTurn>, Vec<StoredTurn>, usize)> {
        let completed_end = if has_pending { self.turns.len().saturating_sub(1) } else { self.turns.len() };
        if completed_end == 0 { return None; }
        let (mut keep_count, mut used) = (0usize, 0usize);
        for turn in self.turns.iter().take(completed_end).rev().filter(|t| t.completed && !t.assistant.trim().is_empty()) {
            let cost = turn.tokens();
            if keep_count >= min_keep && used + cost > keep_budget { break; }
            used += cost;
            keep_count += 1;
        }
        let evict_count = completed_end.saturating_sub(keep_count);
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
    active: Option<Active>,
    invitation: Option<PendingInvitation>,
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
            busy: self.live().is_some_and(|run| run.owner == id && run.kind != Kind::Probe),
            messages: s.turns.iter().flat_map(Turn::ui_messages).collect(),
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
                sessions, health, active: None, invitation: None,
                ctx_size: DEFAULT_CTX_SIZE, persona_tokens: DEFAULT_PERSONA_TOKENS, last_chat_pet: None,
            })),
        }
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

    pub fn record_touch(&self, id: usize, touch_type: &str) {
        self.with_world(id, |w, now| {
            w.refresh_clock(now);
            if w.record_touch(touch_type, now) {
                w.save_error = self.store.save_life(id, &w.life_record(now_unix_secs())).is_err();
            }
        });
    }

    pub fn life_snapshot(&self, id: usize) -> LifeSnapshot {
        self.poll_life(id, None)
    }

    // A temporary call sees current facts but never consumes interactions,
    // memory, text turns or a pending decision from another channel.
    pub fn voice_context(&self, id: usize) -> Option<String> {
        let state = self.state.lock().ok()?;
        if state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send) {
            return None;
        }
        let world = &state.sessions.get(id.checked_sub(1)?)?.world;
        Some(world.compile_turn_directive(None, &[]))
    }

    pub fn life_snapshot_with_stroll(&self, id: usize, allowed: bool) -> LifeSnapshot {
        self.poll_life(id, Some(allowed))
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
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let mut clock = session.world.clock(busy);
        clock.can_put_book = can_put_book;
        session.resume_if_needed(&self.store, id, clock)?;
        session.sync_life(&self.store, id, clock, Some((source, value, revision)))?;
        Ok(session.world.life_snapshot())
    }

    pub fn set_form(&self, id: usize, form: &str) {
        self.with_world(id, |w, _| w.set_form(form));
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
        if !(1..=PET_COUNT).contains(&id) {
            return Err("无效的桌宠编号。".into());
        }
        let mut state = self.state.lock().map_err(|_| "无法读取记忆状态。")?;
        let s = &mut state.sessions[id - 1];
        match action {
            "add" => {
                let clean = text.trim();
                if clean.is_empty() || clean.chars().count() > MAX_MEMORY_CHARS {
                    return Err("记忆内容须在 1 到 256 字之间。".into());
                }
                if s.memories.len() >= MAX_MEMORIES {
                    return Err("最多可保存 30 条长期记忆。".into());
                }
                let next_id = s.next_memory_id;
                s.next_memory_id += 1;
                s.memories.push(MemoryEntry {
                    id: next_id,
                    text: clean.to_owned(),
                    created_at: now_unix_secs(),
                });
                let _ = self.store.save_memories(id, &s.memories);
                s.revision += 1;
            }
            "delete" => {
                let target = mem_id.ok_or("缺少记忆编号。")?;
                let before = s.memories.len();
                s.memories.retain(|m| m.id != target);
                if s.memories.len() != before {
                    s.reset_cache = true;
                    let _ = self.store.save_memories(id, &s.memories);
                    s.revision += 1;
                }
            }
            "clear" => {
                if !s.memories.is_empty() {
                    s.memories.clear();
                    s.reset_cache = true;
                    let _ = self.store.save_memories(id, &s.memories);
                    s.revision += 1;
                }
            }
            _ => return Err("未知的记忆动作。".into()),
        }
        Ok(state.snapshot(id))
    }

    pub fn action(&self, id: usize, action: &str, text: &str) -> Result<Snapshot, String> {
        if !(1..=PET_COUNT).contains(&id) {
            return Err("无效的桌宠编号。".into());
        }
        let mut state = self.state.lock().map_err(|_| "无法读取聊天状态。")?;
        let before = state.connection();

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
                if let Some(run) = state.live().filter(|run| run.owner == id) {
                    run.cancel.store(true, Ordering::Release);
                    if run.phase != ActivityPhase::Idle {
                        let _ = self.activity.send((id, ActivityPhase::Idle));
                    }
                    changed = true;
                }
                let s = &mut state.sessions[id - 1];
                changed |= s.error.take().is_some();
                s.pending_directive = None;
                s.pending_interactions.clear();
                s.pending_recall = None;
                if action == "clear" {
                    s.draft.clear();
                    changed |= !s.turns.is_empty() || !s.summary.is_empty();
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
                    let _ = self.store.clear_session(id);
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

        if kind == Kind::Send {
            let trimmed = text.trim();
            if trimmed.is_empty() || trimmed.chars().take(MAX_INPUT + 1).count() > MAX_INPUT {
                return Err("请输入 1 到 4000 字。".into());
            }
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
            s.push(trimmed.into());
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
            .spawn(move || task.run(id, kind, backend))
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

    fn run_compaction_pass(&self, id: usize, backend: &Arc<dyn Backend>, keep_budget: usize, min_keep: usize, has_pending: bool) -> Result<bool, Failure> {
        let (epoch, prior_summary, compact_turns, stored_turns, evict_count) = {
            let state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
            let s = &state.sessions[id - 1];
            let Some((ct, st, ec)) = s.plan_compaction(keep_budget, min_keep, has_pending) else {
                return Ok(false);
            };
            (s.epoch, s.summary.clone(), ct, st, ec)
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
        if s.epoch != epoch {
            return Ok(false);
        }
        for _ in 0..evict_count {
            s.turns.pop_front();
        }
        let _ = self.store.append_archive(id, epoch, &stored_turns);
        s.archived_count += stored_turns.len();
        s.summary = new_summary;
        s.epoch += 1;
        s.world.epoch = s.epoch;
        s.compaction_count += 1;
        s.last_prompt_tokens = 0;
        s.compaction_warning = None;
        s.reset_cache = true;
        let _ = self.store.save_state(id, &s.to_persisted());
        Ok(true)
    }

    fn maybe_compact(&self, id: usize, kind: Kind, backend: &Arc<dyn Backend>) -> Result<(), Failure> {
        let has_pending = kind == Kind::Send;
        let (ctx_size, persona, est) = {
            let state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
            (state.ctx_size, state.persona_tokens, state.sessions[id - 1].estimated_tokens(state.persona_tokens))
        };
        if kind != Kind::Compact && est < (ctx_size * 85) / 100 { return Ok(()); }
        let pass1_min = if kind == Kind::Compact { 0 } else { 2 };
        if !self.run_compaction_pass(id, backend, (ctx_size * 15) / 100, pass1_min, has_pending)? || !self.is_live() {
            return Ok(());
        }
        let after = |st: &State| st.sessions[id - 1].estimated_tokens(persona);
        let after1 = after(&*self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?);
        if after1 >= (ctx_size * 40) / 100 {
            let pass2_min = if kind == Kind::Compact { 0 } else { 1 };
            let _ = self.run_compaction_pass(id, backend, 0, pass2_min, has_pending)?;
            if let Ok(mut state) = self.state.lock() {
                if after(&state) >= (ctx_size * 40) / 100 {
                    state.sessions[id - 1].compaction_warning = Some("上下文仍较高，建议清理历史或精简记忆。".into());
                }
            }
        }
        Ok(())
    }

    fn run(&self, id: usize, kind: Kind, backend: Arc<dyn Backend>) {
        let outcome = catch_unwind(AssertUnwindSafe(|| -> Result<(Option<ProbeMeta>, Option<ChatDoneMeta>), Failure> {
            if !self.is_live() {
                return Ok((None, None));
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
                        s.pending_directive = Some(s.world.compile_turn_directive(
                            s.pending_recall.as_deref(), &s.pending_interactions,
                        ));
                        if compact_err && s.estimated_tokens(persona) >= (ctx_size * 95) / 100 {
                            s.compaction_warning = Some("自动压缩失败，本次发送已临时裁剪最早历史。".into());
                        }
                        let reset_cache = std::mem::take(&mut s.reset_cache);
                        ChatRequest {
                            messages: s.build_outbound(ctx_size, persona, true),
                            scene: s.world.scene().as_str().to_owned(),
                            summary: (!s.summary.is_empty()).then(|| s.summary.clone()),
                            memories: s.memories.iter().map(|m| m.text.clone()).collect(),
                            max_tokens: 1024,
                            reset_cache,
                        }
                    };
                    let done = backend.run(&req, &self.cancel, &mut |delta| self.emit(delta))?;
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
            let Ok(state) = self.state.lock() else { return; };
            let Some(invite) = state.invitation.as_ref() else { return; };
            if !invite.belongs_to(id, &self.cancel) || !self.is_live() { return; }
            let Some(turn) = state.sessions[id - 1].turns.back() else { return; };
            turn.user.clone()
        };
        let target = catch_unwind(AssertUnwindSafe(|| backend.invite(&text, &self.cancel)))
            .ok().flatten();
        let snapshot = {
            let Ok(mut state) = self.state.lock() else { return; };
            if !state.invitation.as_ref().is_some_and(|i| i.belongs_to(id, &self.cancel)) { return; }
            let Some(invite) = state.invitation.take() else { return; };
            let Some(target) = target else { return; };
            if !self.is_live() || Instant::now() >= invite.expires_at { return; }
            let s = &mut state.sessions[id - 1];
            let clock = s.world.clock(false);
            if s.sync_life(&self.store, id, clock, Some(("invite", &target, invite.revision))).is_err() {
                return;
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
                    if let Some(ctx) = pm.ctx_size.filter(|&v| v >= 512) { state.ctx_size = ctx; }
                    if let Some(pt) = pm.persona_tokens.filter(|&v| v > 0) { state.persona_tokens = pt; }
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
mod tests {
    use super::*;
    use std::time::Duration;

    const TIMEOUT: Duration = Duration::from_secs(3);

    struct PhaseBackend { outbound_log: Arc<Mutex<Vec<Vec<Message>>>> }
    impl Backend for PhaseBackend {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
            Ok(ProbeMeta { ctx_size: Some(1024), persona_tokens: Some(100) })
        }
        fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
            assert!(!req.scene.is_empty());
            self.outbound_log.lock().unwrap().push(req.messages.clone());
            if !req.messages.is_empty() { emit("在的"); }
            Ok(ChatDoneMeta { prompt_tokens: Some(120), cached_tokens: Some(80), ..Default::default() })
        }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { Ok("摘要".into()) }
    }

    struct CompactBackend { resets: Arc<Mutex<Vec<bool>>> }
    impl Backend for CompactBackend {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
            Ok(ProbeMeta { ctx_size: Some(1024), persona_tokens: Some(100) })
        }
        fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
            self.resets.lock().unwrap().push(req.reset_cache);
            emit(&"答".repeat(120));
            Ok(ChatDoneMeta { prompt_tokens: Some(900), cached_tokens: Some(0), ..Default::default() })
        }
        fn compact(&self, _: &str, turns: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> {
            assert!(turns.iter().all(|t| !t.user.contains("<runtime_directive>") && !t.user.contains("[state]")));
            Ok("紧凑摘要".into())
        }
    }

    struct FailingCompactBackend;
    impl Backend for FailingCompactBackend {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
            Ok(ProbeMeta { ctx_size: Some(1024), persona_tokens: Some(100) })
        }
        fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
            assert!(req.messages.len() <= 7);
            emit("好");
            Ok(ChatDoneMeta::default())
        }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { Err(Failure::Offline("离线")) }
    }

    fn action(chat: &Chat, id: usize, command: &str, text: &str) -> Snapshot {
        chat.action(id, command, text).unwrap()
    }

    fn wait_for_slot(chat: &Chat) {
        let end = Instant::now() + TIMEOUT;
        while chat.state.lock().unwrap().active.is_some() {
            assert!(Instant::now() < end, "backend slot was not released");
            thread::sleep(Duration::from_millis(1));
        }
    }

    #[test]
    fn activity_phases_emit_thinking_speaking_idle_and_probe_is_silent() {
        let (tx, rx) = mpsc::channel();
        let log = Arc::new(Mutex::new(Vec::new()));
        let chat = Chat::new(
            Some(Arc::new(PhaseBackend {
                outbound_log: Arc::clone(&log),
            })),
            ChatStore::in_memory(),
            false,
            Arc::new(move |id, p| {
                let _ = tx.send((id, p));
            }),
        );
        action(&chat, 1, "probe", "");
        wait_for_slot(&chat);
        assert!(rx.try_recv().is_err());

        action(&chat, 1, "send", "你好");
        wait_for_slot(&chat);
        let events: Vec<_> = rx.try_iter().collect();
        assert_eq!(events, vec![(1, ActivityPhase::Thinking), (1, ActivityPhase::Speaking), (1, ActivityPhase::Idle)]);
        let snap = action(&chat, 1, "state", "");
        assert_eq!((snap.ctx_size, snap.prompt_tokens, snap.cached_tokens), (1024, 120, 80));

        // Second turn strips <runtime_directive> from turn 1 and injects fresh directive only before turn 2.
        action(&chat, 1, "send", "第二句");
        wait_for_slot(&chat);
        let guard = log.lock().unwrap();
        assert_eq!(guard.len(), 2);
        assert!(guard[0][0].text.contains("<runtime_directive>") && guard[0][0].text.ends_with("你好"));
        assert_eq!(guard[1][0].text, "你好");
        assert!(guard[1][2].text.contains("<runtime_directive>") && guard[1][2].text.ends_with("第二句"));
        let ui_snap = action(&chat, 1, "state", "");
        assert!(ui_snap.messages.iter().all(|m| !m.text.contains("<runtime_directive>")));
    }

    #[test]
    fn memory_crud_sets_reset_cache_and_compaction_archives_preserving_clean_ui_turns() {
        let dir = std::env::temp_dir().join(format!("aqua-chat-unit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let resets = Arc::new(Mutex::new(Vec::new()));
        let chat = Chat::new(
            Some(Arc::new(CompactBackend {
                resets: Arc::clone(&resets),
            })),
            ChatStore::at_root(dir.clone()),
            false,
            Arc::new(|_, _| {}),
        );
        action(&chat, 1, "probe", "");
        wait_for_slot(&chat);

        let added = chat.memory_action(1, "add", "喜欢热白饭", None).unwrap();
        assert_eq!(added.memories.len(), 1);
        let mem_id = added.memories[0].id;

        for i in 0..5 {
            action(&chat, 1, "send", &format!("问题{i}: {}", "字".repeat(80)));
            wait_for_slot(&chat);
        }
        let snap = action(&chat, 1, "state", "");
        assert!(snap.compaction_count >= 1 && snap.archived_count >= 1);
        assert_eq!(snap.summary, "紧凑摘要");
        assert!(snap.messages.iter().all(|m| !m.text.contains("<runtime_directive>") && !m.text.contains("[state]")));

        let after_del = chat.memory_action(1, "delete", "", Some(mem_id)).unwrap();
        assert!(after_del.memories.is_empty());
        action(&chat, 1, "send", "之前的问题还记得吗");
        wait_for_slot(&chat);
        assert_eq!(resets.lock().unwrap().last().copied(), Some(true));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn failed_compaction_keeps_turns_intact_and_trims_outbound_copy_only() {
        let chat = Chat::new(
            Some(Arc::new(FailingCompactBackend)),
            ChatStore::in_memory(),
            false,
            Arc::new(|_, _| {}),
        );
        action(&chat, 1, "probe", "");
        wait_for_slot(&chat);
        for i in 0..6 {
            action(&chat, 1, "send", &format!("第{i}轮{}", "文".repeat(180)));
            wait_for_slot(&chat);
        }
        let snap = action(&chat, 1, "state", "");
        assert_eq!((snap.messages.len(), snap.compaction_count), (12, 0));
    }

    #[test]
    fn snapshots_preserve_base_wire_contract_and_clear_authoritatively() {
        let chat = Chat::new(None, ChatStore::in_memory(), false, Arc::new(|_, _| {}));
        let val = serde_json::to_value(action(&chat, 1, "send", "试写")).unwrap();
        assert_eq!((val["revision"].clone(), val["connection"].clone(), val["busy"].clone()), (serde_json::json!(1), serde_json::json!("local"), serde_json::json!(false)));
        assert_eq!(val["messages"], serde_json::json!([{ "role": "user", "text": "试写" }]));
        assert_eq!((val["error"].clone(), val["epoch"].clone()), (serde_json::Value::Null, serde_json::json!(0)));
        assert!(action(&chat, 1, "clear", "").messages.is_empty());
    }

    #[test]
    fn reading_support_follows_each_form_without_rewriting_existing_activity() {
        let chat = Chat::new(None, ChatStore::in_memory(), false, Arc::new(|_, _| {}));
        let reading = chat.life_action(1, "menu", "read", 0).unwrap();
        assert!(chat.life_action(2, "menu", "read", 0).is_err());
        chat.set_form(1, "mature");
        for source in ["menu", "invite"] {
            assert!(chat
                .life_action(1, source, "read", reading.revision)
                .is_err());
            assert_eq!(chat.life_snapshot(1), reading);
        }
        chat.set_form(2, "q");
        assert!(chat.life_action(2, "menu", "read", 0).is_ok());
        chat.set_form(1, "q");
        assert_eq!(chat.life_snapshot(1), reading);
        let equipped = Chat::new(None, ChatStore::in_memory(), true, Arc::new(|_, _| {}));
        equipped.set_form(1, "mature");
        for id in [1, 2] {
            assert_eq!(
                equipped.life_action(id, "menu", "read", 0).unwrap().posture,
                "read"
            );
        }
    }

    #[test]
    fn life_is_shared_across_forms_but_not_across_pets_or_chat_history() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tmp")
            .join(format!("aqua-life-test-{}-{}", std::process::id(), now_unix_secs()));
        let store = ChatStore::at_root(dir.clone());
        let log = Arc::new(Mutex::new(Vec::new()));
        let backend = PhaseBackend {
            outbound_log: Arc::clone(&log),
        };
        let chat = Chat::new(
            Some(Arc::new(backend)),
            store.clone(),
            false,
            Arc::new(|_, _| {}),
        );
        let reading = chat.life_action(1, "menu", "read", 0).unwrap();
        chat.set_form(1, "mature");
        action(&chat, 1, "send", "在做什么？");
        wait_for_slot(&chat);
        assert_eq!(chat.life_snapshot(1), reading);
        assert_eq!(chat.life_snapshot(2).posture, "idle");
        assert!(log.lock().unwrap()[0][0].text.contains("在沙发边捧书阅读"));
        let stored = store.load_state(1).unwrap();
        assert_eq!(stored.turns[0].user, "在做什么？");
        assert_eq!(stored.turns.len(), 1);
        chat.set_form(1, "q");
        assert_eq!(action(&chat, 1, "state", "").world_state.life, reading);
        let nap = chat.life_action(1, "menu", "nap", 0).unwrap();
        chat.set_form(1, "mature");
        assert_eq!(chat.life_snapshot(1), nap);
        let restarted = Chat::new(None, store.clone(), false, Arc::new(|_, _| {}));
        assert_eq!(restarted.life_snapshot(1), nap);
        assert_eq!(restarted.life_snapshot(2).posture, "idle");
        assert_eq!(action(&restarted, 1, "state", "").messages.len(), 2);
        action(&restarted, 1, "clear", "");
        assert!(store.load_state(1).is_none());
        assert_eq!(store.load_life(1).unwrap().life.snapshot(), nap);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn chat_expires_a_stroll_when_rendering_has_stopped() {
        let chat = Chat::new(None, ChatStore::in_memory(), false, Arc::new(|_, _| {}));
        let moving = {
            let mut state = chat.state.lock().unwrap();
            let session = &mut state.sessions[0];
            let mut clock = session.world.clock(false);
            clock.now -= 30;
            session.world.life = Life::new(clock.now);
            session
                .sync_life(&chat.store, 1, clock, Some(("menu", "stroll", 0)))
                .unwrap();
            session.world.life_snapshot()
        };
        assert!(!chat.stride_allowed(1, moving.revision));
        let stopped = action(&chat, 1, "state", "").world_state.life;
        assert_eq!(stopped.posture, "idle");
        assert_eq!(stopped.outcome, "cancelled");
        assert!(chat
            .life_action(1, "complete", "stroll", moving.revision)
            .is_err());
        assert_eq!(chat.life_snapshot(1), stopped);
    }

    #[test]
    fn stroll_revision_isolated_per_pet_and_invalidated_on_restart() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../tmp")
            .join(format!(
                "aqua-stroll-{}-{}",
                std::process::id(),
                now_unix_secs()
            ));
        let store = ChatStore::at_root(dir.clone());
        let chat = Chat::new(None, store.clone(), false, Arc::new(|_, _| {}));
        let moving = chat.life_action(1, "menu", "stroll", 0).unwrap();
        assert!(chat.stride_allowed(1, moving.revision));
        assert!(!chat.stride_allowed(2, moving.revision));
        assert!(!chat.stride_allowed(0, moving.revision));
        assert_eq!(chat.life_snapshot(1), moving);
        assert_eq!(action(&chat, 1, "state", "").world_state.life, moving);
        assert_eq!(store.load_life(1).unwrap().life.snapshot(), moving);
        let stopped = chat.life_snapshot_with_stroll(1, false);
        assert_eq!(stopped.posture, "idle");
        assert!(!chat.stride_allowed(1, moving.revision));
        assert_eq!(store.load_life(1).unwrap().life.snapshot(), stopped);

        chat.set_form(1, "mature");
        let second = chat.life_action(1, "menu", "stroll", 0).unwrap();
        assert!(chat.stride_allowed(1, second.revision));
        drop(chat);
        let restarted = Chat::new(None, store.clone(), false, Arc::new(|_, _| {}));
        assert!(!restarted.stride_allowed(1, second.revision));
        let restored = restarted.life_snapshot_with_stroll(1, true);
        assert_eq!(restored.posture, "idle");
        assert_eq!(restored.pending, None);
        assert!(restored.revision > second.revision);
        assert!(restarted
            .life_action(1, "complete", "stroll", second.revision)
            .is_err());
        assert_eq!(store.load_life(1).unwrap().life.snapshot(), restored);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_life_write_preserves_last_position_and_revision() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tmp")
            .join(format!("aqua-life-write-test-{}-{}", std::process::id(), now_unix_secs()));
        let store = ChatStore::at_root(dir.clone());
        let chat = Chat::new(None, store.clone(), false, Arc::new(|_, _| {}));
        let reading = chat.life_action(1, "menu", "read", 0).unwrap();
        let blocked = dir.join("pets/pet-1/life.json.tmp");
        std::fs::create_dir(&blocked).unwrap();
        assert!(chat.life_action(1, "menu", "nap", 0).is_err());
        let snapshot = chat.life_snapshot(1);
        assert!(snapshot.save_error);
        assert_eq!(snapshot.revision, reading.revision);
        assert_eq!(snapshot.posture, "read");
        assert_eq!(store.load_life(1).unwrap().life.snapshot(), reading);
        std::fs::remove_dir(&blocked).unwrap();
        assert_eq!(chat.life_snapshot(1), reading);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
