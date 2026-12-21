//! Single-source-of-truth `CompanionRuntime` facade unifying Desktop and IM entry points.
//!
//! Coordinates:
//! - `Chat` / `WorldState` (per-pet conversation & discrete mood/scene)
//! - `context_compiler` (3-layer Prefix-Cache compilation + L1 70%->55% / L2 90%->40% de-bloat)
//! - `MemoryStore` (4-pillar bi-temporal memory, FadeMem/REALM decay, episodes, cold archive)
//! - `omni_router` (local-first hybrid routing + dual-track `{ speech_text, motion_prompt, care_action? }`)
//! - `PolicyGuard` / `StomachQueue` / `UndoLedger` / `CarePerception` (gradual-trust AI Care)

use crate::{
    care_perception::{CareConfig, CareEvent, CarePerception, CareSignal},
    chat::{ActivityPhase, Chat},
    chat_store::ChatStore,
    context_compiler::{
        batch_micro_prune, compile_prompt, CompactionBudget, CompactionError, CompileError,
        CompiledContext, CoreIdentityCard, DebloatStage, DiscreteDirective, HistoryTurn,
        MicroPruneReport, PrunableBlock,
    },
    memory_store::{
        ArchiveTurn, MemoryError, MemoryScope, MemoryStore, RetrievalHit, RetrievalQuery,
        SleepConsolidationReport,
    },
    omni_router::{
        parse_dual_track, select_route, CareActionHint,
        DualTrackResponse, RouteDecision, RouteRequest,
    },
    policy_guard::{FileOp, GuardError, PolicyGuard},
    stomach::{ExecutionReceipt, IngestSource, OrganizePlan, PlanStatus, StomachError, StomachItem, StomachQueue},
    undo_ledger::{UndoError, UndoLedger, UndoReport},
    world_state::WorldState,
};
use std::{path::PathBuf, sync::Arc};

const SHARED_STOMACH_TASK_KEY: &str = "stomach-active";

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RuntimeConfig {
    pub character_id: String,
    pub form: String,
    pub data_root: Option<PathBuf>,
    pub allowlist_roots: Vec<PathBuf>,
    pub care: CareConfig,
}

impl RuntimeConfig {
    pub fn in_memory(allowlist_roots: Vec<PathBuf>) -> Self {
        Self {
            character_id: "aqua".into(),
            form: "q".into(),
            data_root: None,
            allowlist_roots,
            care: CareConfig::default(),
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IngestOutcome {
    pub episode_id: String,
    pub items: Vec<StomachItem>,
    pub motion_prompt: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TurnOutcome {
    pub episode_id: Option<String>,
    pub route: RouteDecision,
    pub response: DualTrackResponse,
    pub recalled: Vec<RetrievalHit>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OrganizeOutcome {
    pub plan: OrganizePlan,
    pub receipt: Option<ExecutionReceipt>,
    pub needs_confirmation: bool,
    pub rejected: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpitUndoOutcome {
    pub report: UndoReport,
    pub response: DualTrackResponse,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DebloatOutcome {
    pub stage_before: DebloatStage,
    pub micro_prune: MicroPruneReport,
    pub needs_l2_compaction: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RuntimeError {
    Guard(GuardError),
    Memory(MemoryError),
    Stomach(StomachError),
    Undo(UndoError),
    Compile(CompileError),
    Compaction(CompactionError),
}

impl From<GuardError> for RuntimeError { fn from(e: GuardError) -> Self { Self::Guard(e) } }
impl From<MemoryError> for RuntimeError { fn from(e: MemoryError) -> Self { Self::Memory(e) } }
impl From<StomachError> for RuntimeError { fn from(e: StomachError) -> Self { Self::Stomach(e) } }
impl From<UndoError> for RuntimeError { fn from(e: UndoError) -> Self { Self::Undo(e) } }
impl From<CompileError> for RuntimeError { fn from(e: CompileError) -> Self { Self::Compile(e) } }
impl From<CompactionError> for RuntimeError { fn from(e: CompactionError) -> Self { Self::Compaction(e) } }

/// Shared companion domain facade for Desktop 3D and IM channels.
pub struct CompanionRuntime {
    pub character_id: String,
    pub chat: Chat,
    pub world: WorldState,
    pub memory: MemoryStore,
    pub policy_guard: PolicyGuard,
    pub stomach: StomachQueue,
    pub undo_ledger: UndoLedger,
    pub care: CarePerception,
}

impl CompanionRuntime {
    pub fn new(config: RuntimeConfig) -> Result<Self, RuntimeError> {
        let policy_guard = PolicyGuard::new(config.allowlist_roots)?;
        let (chat_store, memory, undo_ledger) = match config.data_root {
            Some(root) => (
                ChatStore::at_root(root.join("chat")),
                MemoryStore::at_root(root.join("memory"))?,
                UndoLedger::at_path(root.join("undo_ledger.json"))?,
            ),
            None => (ChatStore::in_memory(), MemoryStore::in_memory(), UndoLedger::in_memory()),
        };
        let chat = Chat::new(None, chat_store, true, Arc::new(|_, _: ActivityPhase| {}));
        let world = WorldState::new(&config.form, true);
        Ok(Self {
            character_id: config.character_id,
            chat,
            world,
            memory,
            policy_guard,
            stomach: StomachQueue::new(),
            undo_ledger,
            care: CarePerception::new(config.care),
        })
    }

    /// Ingests files into the shared stomach queue (metadata & preview hash ONLY)
    /// and binds them to an active episode key so a follow-up IM message stays linked.
    pub fn ingest_files(
        &mut self,
        paths: &[PathBuf],
        source: IngestSource,
        timestamp: u64,
    ) -> Result<IngestOutcome, RuntimeError> {
        let channel = match &source {
            IngestSource::DesktopDrop => "desktop",
            IngestSource::ImAttachment { channel, .. } => channel.as_str(),
        };
        let items = self.stomach.ingest(paths, source.clone(), timestamp)?;
        let episode_id = self.memory.segment_turn_episode(
            channel,
            "stomach_ingest",
            Some(SHARED_STOMACH_TASK_KEY),
            timestamp,
            false,
        )?;
        Ok(IngestOutcome {
            episode_id,
            items,
            motion_prompt: "张嘴期待接住文件并轻轻吞咽",
        })
    }

    /// Routes a Desktop or IM turn through episode segmentation, hybrid recall,
    /// local-first Omni router and actual delivery. The host returns the number
    /// of Unicode scalar values delivered before cancellation (zero for silence).
    #[allow(clippy::too_many_arguments)]
    pub fn handle_turn(
        &mut self,
        channel: &str,
        topic_key: &str,
        user_text: &str,
        raw_model_reply: Option<&str>,
        route_req: &RouteRequest,
        timestamp: u64,
        explicit_boundary: bool,
        deliver: impl FnOnce(&DualTrackResponse) -> usize,
    ) -> Result<TurnOutcome, RuntimeError> {
        let route = select_route(route_req);
        let response = match (route.target, raw_model_reply) {
            (crate::omni_router::BackendTarget::OfflineFallback, _) | (_, None) => DualTrackResponse::silent(),
            (_, Some(raw)) => parse_dual_track(raw),
        };
        let delivered = deliver(&response);
        let assistant: String = response.speech_text.chars().take(delivered).collect();
        // An autonomous gesture is not a conversation or an episode boundary.
        if user_text.trim().is_empty() && assistant.is_empty() {
            return Ok(TurnOutcome { episode_id: None, route, response, recalled: Vec::new() });
        }
        let active_task = (!self.stomach.items().is_empty()).then_some(SHARED_STOMACH_TASK_KEY);
        let episode_id = self.memory.segment_turn_episode(
            channel,
            topic_key,
            active_task,
            timestamp,
            explicit_boundary,
        )?;
        let recalled = self.memory.recall(
            &RetrievalQuery {
                query: user_text.to_owned(),
                scope: MemoryScope::Owner,
                character_id: self.character_id.clone(),
                entity_hint: None,
                time_from: None,
                time_to: None,
                space_item_hint: None,
                episode_id: Some(episode_id.clone()),
                include_historical: false,
                max_items: 5,
                max_chars: 1_500,
            },
            timestamp,
        );
        let source_id = self.memory.next_turn_source(&episode_id);
        self.memory.push_active_turn(ArchiveTurn {
            source_id,
            episode_id: Some(episode_id.clone()),
            scope: MemoryScope::Owner.as_str().to_owned(),
            character_id: self.character_id.clone(),
            user: user_text.to_owned(),
            assistant,
            timestamp,
        })?;

        Ok(TurnOutcome { episode_id: Some(episode_id), route, response, recalled })
    }

    /// Validates an organize plan against `PolicyGuard`. Auto-executes ONLY pure
    /// inside-allowlist moves/renames with no conflicts; outside-allowlist requires
    /// explicit `confirmed = true`; hard delete is always rejected with zero disk mutation.
    pub fn plan_and_execute_organize(
        &mut self,
        instruction: &str,
        ops: Vec<FileOp>,
        confirmed: bool,
        now: u64,
    ) -> Result<OrganizeOutcome, RuntimeError> {
        let plan = self.stomach.plan_organize(instruction, ops, &self.policy_guard);
        match &plan.status {
            PlanStatus::Rejected { .. } => Ok(OrganizeOutcome {
                plan,
                receipt: None,
                needs_confirmation: false,
                rejected: true,
            }),
            PlanStatus::NeedsConfirmation { .. } if !confirmed => Ok(OrganizeOutcome {
                plan,
                receipt: None,
                needs_confirmation: true,
                rejected: false,
            }),
            PlanStatus::ReadyToExecute | PlanStatus::NeedsConfirmation { .. } => {
                let receipt = self.stomach.execute_plan(
                    &plan.plan_id,
                    confirmed,
                    &self.policy_guard,
                    &mut self.undo_ledger,
                    now,
                )?;
                Ok(OrganizeOutcome {
                    plan,
                    receipt: Some(receipt),
                    needs_confirmation: false,
                    rejected: false,
                })
            }
            PlanStatus::Executed { .. } => Ok(OrganizeOutcome {
                plan,
                receipt: None,
                needs_confirmation: false,
                rejected: false,
            }),
        }
    }

    /// Reverses a recorded batch in strict LIFO order via `UndoLedger`.
    pub fn spit_out_undo(&mut self, batch_id: &str) -> Result<SpitUndoOutcome, RuntimeError> {
        let report = self.undo_ledger.spit_out_undo(batch_id)?;
        let speech_text = if report.fully_restored {
            format!("咳咳，把 {} 个文件原样吐回原来的地方啦～", report.restored_in_order.len())
        } else {
            format!(
                "吐回了 {} 个文件，有 {} 处冲突我不敢覆盖你的新文件。",
                report.restored_in_order.len(),
                report.conflicts.len()
            )
        };
        Ok(SpitUndoOutcome {
            report,
            response: DualTrackResponse {
                speech_text,
                motion_prompt: Some("咳嗽吐出并把文件轻轻推回原处".into()),
                care_action: Some(CareActionHint::SpitUndo),
            },
        })
    }

    /// Compiles a 3-layer Prefix-Cache-friendly prompt using current discrete world tags.
    pub fn compile_turn_context(
        &self,
        card: &CoreIdentityCard,
        scene_skill: &str,
        verified_memories: &[String],
        history: &[HistoryTurn],
        local_clock: &str,
        latest_user_message: &str,
    ) -> Result<CompiledContext, RuntimeError> {
        let directive = DiscreteDirective {
            scene: self.world.scene().as_str().to_owned(),
            tier_label: "亲近".into(),
            mood_label: self.world.mood.clone(),
            tone_hint: None,
            local_clock: local_clock.to_owned(),
            activity_state: Some(self.world.life.posture().to_owned()),
            speaker_label: Some("主人".into()),
            unreadable_media: None,
            recall_snippets: Vec::new(),
        };
        Ok(compile_prompt(card, scene_skill, verified_memories, None, history, &directive, latest_user_message)?)
    }

    /// Runs L1 hysteresis batch micro-pruning (`70% -> 55%`) and reports whether
    /// L2 atomic hard-budget compaction (`>= 90%`) is still required.
    pub fn debloat_blocks(
        &self,
        blocks: &mut [PrunableBlock],
        window_w: usize,
        fixed_b: usize,
        reserve_r: usize,
        keep_latest_pairs_k: usize,
    ) -> Result<DebloatOutcome, RuntimeError> {
        let budget = CompactionBudget::compute(window_w, fixed_b, reserve_r)?;
        let raw_tokens = fixed_b + reserve_r + blocks.iter().map(|b| crate::chat::estimate_tokens(&b.content) + 4).sum::<usize>();
        let stage_before = budget.debloat_stage(raw_tokens);
        let micro_prune = batch_micro_prune(blocks, window_w, fixed_b, reserve_r, keep_latest_pairs_k)?;
        let needs_l2_compaction = budget.should_compact(micro_prune.after_tokens);
        Ok(DebloatOutcome { stage_before, micro_prune, needs_l2_compaction })
    }

    pub fn care_tick(&mut self, signal: CareSignal, now: u64) -> Option<CareEvent> {
        self.care.tick(signal, now)
    }

    pub fn sleep_consolidate<F>(
        &mut self,
        now: u64,
        batch_size: usize,
        should_preempt: F,
    ) -> Result<SleepConsolidationReport, RuntimeError>
    where
        F: FnMut() -> bool,
    {
        Ok(self.memory.sleep_consolidate(now, batch_size, should_preempt)?)
    }

    pub fn historical_quote_by_source(&self, source_id: &str) -> Result<Option<ArchiveTurn>, RuntimeError> {
        let Some(ptr) = self.memory.lookup_archive_by_source(source_id).cloned() else {
            return Ok(None);
        };
        Ok(Some(self.memory.retrieve_archived(&ptr)?))
    }
}
