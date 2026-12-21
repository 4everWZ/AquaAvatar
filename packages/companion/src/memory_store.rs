//! 4-pillar memory lifecycle keeping hot storage lean (`< 20 MB` target).
//!
//! Includes:
//! - Bi-temporal 4 timestamps (`t_ingested`, `valid_from`, `valid_until`, `invalidated_at`)
//! - 5 lifecycle tiers (`Pinned`, `Trait`, `Project`, `Event`, `Ephemeral`)
//! - Lightweight indexed `EntityEdge` table (no Neo4j / external graph DB)
//! - Differential adaptive forgetting + verified-only reconsolidation (FadeMem / REALM)
//! - Episode segmentation with cross-channel shared-task/stomach continuity
//! - Preemptible, cursor-checkpointed, idempotent `sleep_consolidate()`

pub use crate::memory_archive::{
    fnv1a_64, hybrid_tokens, month_key_from_unix, AqzCodec, ArchiveError, ArchivePointer,
    ArchiveTurn, ColdArchiveCodec, FsStorageBackend, StorageBackend,
};
use crate::memory_archive::{append_archive_record, read_archive_record};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::PathBuf,
};

pub const DEFAULT_MEMORY_LIMIT: usize = 100;
pub const CANDIDATE_TTL_SECS: u64 = 7 * 24 * 3600;
pub const EPHEMERAL_TTL_SECS: u64 = 24 * 3600;
pub const TRAIT_HALF_LIFE_SECS: u64 = 180 * 86_400;
pub const PROJECT_HALF_LIFE_SECS: u64 = 30 * 86_400;
pub const EPHEMERAL_HALF_LIFE_SECS: u64 = 86_400;
pub const MAX_HALF_LIFE_SECS: u64 = 365 * 86_400;
pub const DEMOTE_THRESHOLD: f32 = 0.15;
pub const RECONSOLIDATE_COOLDOWN_SECS: u64 = 300;
pub const EPISODE_INACTIVITY_GAP_SECS: u64 = 30 * 60;
pub const DEFAULT_RECALL_MAX_ITEMS: usize = 5;
pub const DEFAULT_RECALL_MAX_CHARS: usize = 1_500;
pub const HOT_STORE_SOFT_LIMIT_BYTES: u64 = 20 * 1024 * 1024;
pub const MAX_CLAIM_CHARS: usize = 1_000;
const HOT_DB_KEY: &str = "hot_memories.json";
const PROMOTE_MIN_DISTINCT_SOURCES: usize = 2;
const EXPLICIT_PROMOTE_CONFIDENCE: f32 = 0.9;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemoryScope {
    Owner,
    Public,
}

impl MemoryScope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Public => "public",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemoryStatus {
    Candidate,
    Verified,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemoryTier {
    Pinned,
    #[default]
    Trait,
    Project,
    Event,
    Ephemeral,
}

impl MemoryTier {
    pub fn default_half_life_secs(self) -> Option<u64> {
        match self {
            Self::Pinned => None,
            Self::Trait => Some(TRAIT_HALF_LIFE_SECS),
            Self::Project => Some(PROJECT_HALF_LIFE_SECS),
            Self::Event => None,
            Self::Ephemeral => Some(EPHEMERAL_HALF_LIFE_SECS),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EvidenceKind {
    OwnerStatement,
    VerifiedEvent,
    ToolReceipt,
    ModelOutput,
    Summary,
    Draft,
}

impl EvidenceKind {
    pub fn is_model_derived(self) -> bool {
        matches!(self, Self::ModelOutput | Self::Summary | Self::Draft)
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct SupersededClaim {
    pub claim: String,
    pub replaced_at: u64,
    pub revision: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MemoryRecord {
    pub id: u64,
    pub scope: MemoryScope,
    pub character_id: String,
    pub subject: String,
    pub claim: String,
    #[serde(default)]
    pub space_item: Option<String>,
    pub status: MemoryStatus,
    #[serde(default)]
    pub tier: MemoryTier,
    pub revision: u64,
    pub source_ids: Vec<String>,
    pub non_model_source_ids: Vec<String>,
    pub evidence_kind: EvidenceKind,
    pub confidence: f32,
    // Bi-temporal 4 timestamps:
    pub t_ingested: u64,
    pub valid_from: u64,
    pub valid_until: Option<u64>,
    pub invalidated_at: Option<u64>,
    // Adaptive forgetting & verified-only reconsolidation:
    pub strength: f32,
    pub half_life_secs: Option<u64>,
    #[serde(default)]
    pub demoted: bool,
    #[serde(default)]
    pub last_reconsolidated_episode: Option<String>,
    #[serde(default)]
    pub last_reconsolidated_at: Option<u64>,
    #[serde(default)]
    pub episode_id: Option<String>,
    #[serde(default)]
    pub superseded_values: Vec<SupersededClaim>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EntityEdgeInput {
    pub src_entity: String,
    pub relation: String,
    pub dst_entity: String,
    pub source_id: String,
    pub episode_id: Option<String>,
    pub now: u64,
    pub valid_until: Option<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct EntityEdge {
    pub edge_id: u64,
    pub src_entity: String,
    pub relation: String,
    pub dst_entity: String,
    pub source_id: String,
    pub episode_id: Option<String>,
    pub t_ingested: u64,
    pub valid_from: u64,
    pub valid_until: Option<u64>,
    pub invalidated_at: Option<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct EpisodeRecord {
    pub episode_id: String,
    pub channel: String,
    pub topic_key: String,
    pub active_task_id: Option<String>,
    pub started_at: u64,
    pub last_activity_at: u64,
    pub closed_at: Option<u64>,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ToolBlobEntry {
    pub blob_id: String,
    pub summary: String,
    pub byte_size: usize,
    pub expires_at: u64,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct SuppressionTombstone {
    pub claim_hash: String,
    pub source_ids: Vec<String>,
    pub forgotten_at: u64,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub struct SleepCursor {
    pub next_memory_idx: usize,
    pub next_episode_idx: usize,
    pub last_run_at: u64,
    pub last_completed_at: Option<u64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ProposeInput {
    pub scope: MemoryScope,
    pub character_id: String,
    pub subject: String,
    pub claim: String,
    pub space_item: Option<String>,
    pub source_id: String,
    pub evidence_kind: EvidenceKind,
    pub confidence: f32,
    pub now: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ProposeMeta {
    pub tier: MemoryTier,
    pub valid_from: Option<u64>,
    pub valid_until: Option<u64>,
    pub episode_id: Option<String>,
}

impl Default for ProposeMeta {
    fn default() -> Self {
        Self { tier: MemoryTier::Trait, valid_from: None, valid_until: None, episode_id: None }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RetrievalQuery {
    pub query: String,
    pub scope: MemoryScope,
    pub character_id: String,
    pub entity_hint: Option<String>,
    pub time_from: Option<u64>,
    pub time_to: Option<u64>,
    pub space_item_hint: Option<String>,
    pub episode_id: Option<String>,
    pub include_historical: bool,
    pub max_items: usize,
    pub max_chars: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RetrievalHit {
    pub memory_id: u64,
    pub subject: String,
    pub claim: String,
    pub status: MemoryStatus,
    pub tier: MemoryTier,
    pub score: f32,
    pub effective_strength: f32,
    pub historical: bool,
    pub source_ids: Vec<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EvictionReport {
    pub evicted_candidates: usize,
    pub evicted_tool_blobs: usize,
    pub demoted_memories: usize,
    pub expired_events: usize,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CompactStoreReport {
    pub hot_bytes_before: u64,
    pub hot_bytes_after: u64,
    pub evicted_candidates: usize,
    pub evicted_tool_blobs: usize,
    pub verified_count: usize,
    pub candidate_count: usize,
    pub under_soft_limit: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SleepConsolidationReport {
    pub preempted: bool,
    pub memories_scanned: usize,
    pub demoted_or_expired: usize,
    pub evicted_ephemeral: usize,
    pub episodes_archived: usize,
    pub turns_rolled_to_cold: usize,
    pub cursor_after: SleepCursor,
    pub hot_bytes_after: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MemoryError {
    RejectedNoise,
    RejectedCredential,
    InvalidClaim,
    Suppressed,
    CapacityReached { count: usize, limit: usize },
    NotFound(u64),
    ReconsolidationBlocked(&'static str),
    Io(String),
    CorruptArchive(String),
}

impl From<ArchiveError> for MemoryError {
    fn from(err: ArchiveError) -> Self {
        match err {
            ArchiveError::Io(m) => Self::Io(m),
            ArchiveError::Corrupt(m) => Self::CorruptArchive(m),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct PersistedMemoryDb {
    next_id: u64,
    next_edge_id: u64,
    next_episode_seq: u64,
    records: Vec<MemoryRecord>,
    edges: Vec<EntityEdge>,
    episodes: Vec<EpisodeRecord>,
    active_turns: Vec<ArchiveTurn>,
    tombstones: Vec<SuppressionTombstone>,
    suppressed_hashes: BTreeSet<String>,
    suppressed_sources: BTreeSet<String>,
    tool_blobs: Vec<ToolBlobEntry>,
    archive_index: Vec<(String, ArchivePointer)>,
    archive_line_counts: BTreeMap<String, u64>,
    sleep_cursor: SleepCursor,
}

pub struct MemoryStore {
    root: Option<PathBuf>,
    backend: Option<Box<dyn StorageBackend>>,
    codec: Box<dyn ColdArchiveCodec>,
    limit: usize,
    db: PersistedMemoryDb,
}

impl MemoryStore {
    pub fn in_memory() -> Self {
        Self {
            root: None,
            backend: None,
            codec: Box::new(AqzCodec),
            limit: DEFAULT_MEMORY_LIMIT,
            db: PersistedMemoryDb { next_id: 1, next_edge_id: 1, next_episode_seq: 1, ..Default::default() },
        }
    }

    pub fn at_root(root: PathBuf) -> Result<Self, MemoryError> {
        let mut store = Self {
            backend: Some(Box::new(FsStorageBackend::new(root.clone()))),
            root: Some(root),
            codec: Box::new(AqzCodec),
            limit: DEFAULT_MEMORY_LIMIT,
            db: PersistedMemoryDb { next_id: 1, next_edge_id: 1, next_episode_seq: 1, ..Default::default() },
        };
        store.load_hot()?;
        Ok(store)
    }

    pub fn with_limit(mut self, limit: usize) -> Self { self.limit = limit; self }
    pub fn with_codec(mut self, codec: Box<dyn ColdArchiveCodec>) -> Self { self.codec = codec; self }
    fn archive_dir(&self) -> Option<PathBuf> { self.root.as_ref().map(|r| r.join("archive")) }

    fn load_hot(&mut self) -> Result<(), MemoryError> {
        let Some(backend) = self.backend.as_ref() else { return Ok(()); };
        let Some(raw) = backend.load_bytes(HOT_DB_KEY)? else { return Ok(()); };
        self.db = serde_json::from_slice(&raw).map_err(|e| MemoryError::Io(e.to_string()))?;
        if self.db.next_id == 0 {
            self.db.next_id = self.db.records.iter().map(|r| r.id).max().unwrap_or(0) + 1;
        }
        if self.db.next_edge_id == 0 {
            self.db.next_edge_id = self.db.edges.iter().map(|e| e.edge_id).max().unwrap_or(0) + 1;
        }
        if self.db.next_episode_seq == 0 {
            self.db.next_episode_seq = self.db.episodes.len() as u64 + 1;
        }
        Ok(())
    }

    fn save_hot(&self) -> Result<(), MemoryError> {
        let Some(backend) = self.backend.as_ref() else { return Ok(()); };
        let bytes = serde_json::to_vec(&self.db).map_err(|e| MemoryError::Io(e.to_string()))?;
        backend.save_bytes(HOT_DB_KEY, &bytes)?;
        Ok(())
    }

    pub fn hot_bytes(&self) -> u64 {
        self.backend.as_ref().map(|b| b.byte_len(HOT_DB_KEY)).unwrap_or_else(|| {
            serde_json::to_vec(&self.db).map(|v| v.len() as u64).unwrap_or(0)
        })
    }

    pub fn len(&self) -> usize { self.db.records.len() }
    pub fn is_empty(&self) -> bool { self.db.records.is_empty() }
    pub fn active_turn_count(&self) -> usize { self.db.active_turns.len() }
    pub fn archived_pointer_count(&self) -> usize { self.db.archive_index.len() }
    pub fn sleep_cursor(&self) -> &SleepCursor { &self.db.sleep_cursor }
    pub fn get(&self, id: u64) -> Option<&MemoryRecord> { self.db.records.iter().find(|r| r.id == id) }
    pub fn verified_count(&self) -> usize {
        self.db.records.iter().filter(|r| r.status == MemoryStatus::Verified && !r.demoted && r.invalidated_at.is_none()).count()
    }

    pub fn propose(&mut self, input: ProposeInput) -> Result<MemoryRecord, MemoryError> {
        self.propose_with_meta(input, ProposeMeta::default())
    }

    pub fn propose_with_meta(&mut self, input: ProposeInput, meta: ProposeMeta) -> Result<MemoryRecord, MemoryError> {
        let claim = input.claim.trim();
        let subject = input.subject.trim();
        if claim.is_empty() || subject.is_empty() || claim.chars().count() > MAX_CLAIM_CHARS {
            return Err(MemoryError::InvalidClaim);
        }
        if contains_credential(claim) { return Err(MemoryError::RejectedCredential); }
        if is_noise_chatter(claim) { return Err(MemoryError::RejectedNoise); }

        let claim_hash = normalized_claim_hash(input.scope, &input.character_id, subject, claim);
        if self.db.suppressed_hashes.contains(&claim_hash)
            || self.db.suppressed_sources.contains(&input.source_id)
        {
            return Err(MemoryError::Suppressed);
        }

        if let Some(idx) = self.db.records.iter().position(|r| {
            r.invalidated_at.is_none()
                && normalized_claim_hash(r.scope, &r.character_id, &r.subject, &r.claim) == claim_hash
        }) {
            let mut rec = self.db.records[idx].clone();
            if !rec.source_ids.contains(&input.source_id) {
                rec.source_ids.push(input.source_id.clone());
            }
            if !input.evidence_kind.is_model_derived() && !rec.non_model_source_ids.contains(&input.source_id) {
                rec.non_model_source_ids.push(input.source_id.clone());
            }
            rec.confidence = rec.confidence.max(input.confidence);
            if rec.status == MemoryStatus::Candidate && should_promote(&rec, input.evidence_kind, input.confidence) {
                if self.verified_count() >= self.limit {
                    return Err(MemoryError::CapacityReached { count: self.verified_count(), limit: self.limit });
                }
                rec.status = MemoryStatus::Verified;
                rec.revision += 1;
                if meta.valid_until.is_none() && rec.tier != MemoryTier::Event && rec.tier != MemoryTier::Ephemeral {
                    rec.valid_until = None;
                }
            }
            self.db.records[idx] = rec.clone();
            self.save_hot()?;
            return Ok(rec);
        }

        let is_model = input.evidence_kind.is_model_derived();
        let non_model_source_ids = if is_model { Vec::new() } else { vec![input.source_id.clone()] };
        let promote_now = input.evidence_kind == EvidenceKind::OwnerStatement
            && input.confidence >= EXPLICIT_PROMOTE_CONFIDENCE;
        if promote_now && self.verified_count() >= self.limit {
            return Err(MemoryError::CapacityReached { count: self.verified_count(), limit: self.limit });
        }

        let valid_until = meta.valid_until.or_else(|| {
            if meta.tier == MemoryTier::Ephemeral {
                Some(input.now.saturating_add(EPHEMERAL_TTL_SECS))
            } else if !promote_now && meta.tier != MemoryTier::Pinned {
                Some(input.now.saturating_add(CANDIDATE_TTL_SECS))
            } else {
                None
            }
        });
        let record = MemoryRecord {
            id: self.db.next_id,
            scope: input.scope,
            character_id: input.character_id,
            subject: subject.to_owned(),
            claim: claim.to_owned(),
            space_item: input.space_item,
            status: if promote_now { MemoryStatus::Verified } else { MemoryStatus::Candidate },
            tier: meta.tier,
            revision: 1,
            source_ids: vec![input.source_id],
            non_model_source_ids,
            evidence_kind: input.evidence_kind,
            confidence: input.confidence,
            t_ingested: input.now,
            valid_from: meta.valid_from.unwrap_or(input.now),
            valid_until,
            invalidated_at: None,
            strength: 1.0,
            half_life_secs: meta.tier.default_half_life_secs(),
            demoted: false,
            last_reconsolidated_episode: None,
            last_reconsolidated_at: None,
            episode_id: meta.episode_id,
            superseded_values: Vec::new(),
        };
        self.db.next_id += 1;
        self.db.records.push(record.clone());
        self.save_hot()?;
        Ok(record)
    }

    /// In-place correction preserves `id`, records superseded value, and bumps `revision`.
    pub fn correct(&mut self, id: u64, new_claim: &str, new_source_id: &str, now: u64) -> Result<MemoryRecord, MemoryError> {
        let trimmed = new_claim.trim();
        if trimmed.is_empty() || trimmed.chars().count() > MAX_CLAIM_CHARS { return Err(MemoryError::InvalidClaim); }
        if contains_credential(trimmed) { return Err(MemoryError::RejectedCredential); }
        let Some(rec) = self.db.records.iter_mut().find(|r| r.id == id) else { return Err(MemoryError::NotFound(id)); };
        let old = rec.claim.clone();
        rec.superseded_values.push(SupersededClaim { claim: old, replaced_at: now, revision: rec.revision });
        rec.claim = trimmed.to_owned();
        rec.revision += 1;
        rec.evidence_kind = EvidenceKind::OwnerStatement;
        rec.status = MemoryStatus::Verified;
        rec.invalidated_at = None;
        rec.demoted = false;
        rec.strength = 1.0;
        if rec.tier != MemoryTier::Event && rec.tier != MemoryTier::Ephemeral {
            rec.valid_until = None;
        }
        if !rec.source_ids.iter().any(|s| s == new_source_id) { rec.source_ids.push(new_source_id.to_owned()); }
        if !rec.non_model_source_ids.iter().any(|s| s == new_source_id) { rec.non_model_source_ids.push(new_source_id.to_owned()); }
        let updated = rec.clone();
        self.save_hot()?;
        Ok(updated)
    }

    /// Cancels/invalidates a record (transaction-time) without erasing its history.
    pub fn invalidate(&mut self, id: u64, now: u64) -> Result<MemoryRecord, MemoryError> {
        let Some(rec) = self.db.records.iter_mut().find(|r| r.id == id) else { return Err(MemoryError::NotFound(id)); };
        rec.invalidated_at = Some(now);
        rec.demoted = true;
        rec.revision += 1;
        let out = rec.clone();
        self.save_hot()?;
        Ok(out)
    }

    /// Forgets a memory and writes suppression tombstones blocking resurrection.
    pub fn forget(&mut self, id: u64, now: u64) -> Result<SuppressionTombstone, MemoryError> {
        let Some(idx) = self.db.records.iter().position(|r| r.id == id) else { return Err(MemoryError::NotFound(id)); };
        let removed = self.db.records.remove(idx);
        let claim_hash = normalized_claim_hash(removed.scope, &removed.character_id, &removed.subject, &removed.claim);
        self.db.suppressed_hashes.insert(claim_hash.clone());
        for sid in &removed.source_ids { self.db.suppressed_sources.insert(sid.clone()); }
        let tombstone = SuppressionTombstone { claim_hash, source_ids: removed.source_ids, forgotten_at: now };
        self.db.tombstones.push(tombstone.clone());
        self.save_hot()?;
        Ok(tombstone)
    }

    /// Verified-only reconsolidation (echo-chamber guardrail): call ONLY on genuine user
    /// confirmation/echo/corroboration, NEVER from plain `recall()`.
    pub fn reconsolidate(&mut self, id: u64, episode_id: &str, now: u64) -> Result<MemoryRecord, MemoryError> {
        let Some(rec) = self.db.records.iter_mut().find(|r| r.id == id) else { return Err(MemoryError::NotFound(id)); };
        if rec.invalidated_at.is_some() { return Err(MemoryError::ReconsolidationBlocked("invalidated")); }
        if rec.tier == MemoryTier::Ephemeral { return Err(MemoryError::ReconsolidationBlocked("ephemeral")); }
        if rec.tier == MemoryTier::Event && rec.valid_until.is_some_and(|vu| vu <= now) {
            return Err(MemoryError::ReconsolidationBlocked("expired_event"));
        }
        if rec.last_reconsolidated_episode.as_deref() == Some(episode_id) {
            return Err(MemoryError::ReconsolidationBlocked("same_episode_already_reinforced"));
        }
        if rec.last_reconsolidated_at.is_some_and(|t| now.saturating_sub(t) < RECONSOLIDATE_COOLDOWN_SECS) {
            return Err(MemoryError::ReconsolidationBlocked("cooldown"));
        }
        let decayed = effective_strength(rec, now);
        rec.strength = (decayed + 0.35).min(1.0);
        if let Some(hl) = rec.half_life_secs {
            rec.half_life_secs = Some(((hl as f64) * 1.25).round().min(MAX_HALF_LIFE_SECS as f64) as u64);
        }
        rec.demoted = false;
        rec.last_reconsolidated_episode = Some(episode_id.to_owned());
        rec.last_reconsolidated_at = Some(now);
        rec.revision += 1;
        let out = rec.clone();
        self.save_hot()?;
        Ok(out)
    }

    pub fn add_entity_edge(&mut self, input: EntityEdgeInput) -> Result<EntityEdge, MemoryError> {
        let edge = EntityEdge {
            edge_id: self.db.next_edge_id,
            src_entity: input.src_entity,
            relation: input.relation,
            dst_entity: input.dst_entity,
            source_id: input.source_id,
            episode_id: input.episode_id,
            t_ingested: input.now,
            valid_from: input.now,
            valid_until: input.valid_until,
            invalidated_at: None,
        };
        self.db.next_edge_id += 1;
        self.db.edges.push(edge.clone());
        self.save_hot()?;
        Ok(edge)
    }

    pub fn invalidate_entity_edge(&mut self, edge_id: u64, now: u64) -> Result<(), MemoryError> {
        let Some(edge) = self.db.edges.iter_mut().find(|e| e.edge_id == edge_id) else {
            return Err(MemoryError::NotFound(edge_id));
        };
        edge.invalidated_at = Some(now);
        self.save_hot()
    }

    pub fn query_entity_edges(&self, entity: &str, as_of: u64, include_invalidated: bool) -> Vec<&EntityEdge> {
        self.db.edges.iter().filter(|e| {
            let matches = e.src_entity == entity || e.dst_entity == entity;
            if !matches { return false; }
            if !include_invalidated && (e.invalidated_at.is_some() || e.valid_until.is_some_and(|vu| vu <= as_of)) {
                return false;
            }
            true
        }).collect()
    }

    /// Segments a turn into an `episode_id`. Cross-channel switches preserve continuity
    /// ONLY when sharing an active `task_id` / `stomach` item within the 30-minute gap.
    pub fn segment_turn_episode(
        &mut self,
        channel: &str,
        topic_key: &str,
        active_task_id: Option<&str>,
        timestamp: u64,
        explicit_boundary: bool,
    ) -> Result<String, MemoryError> {
        if !explicit_boundary {
            if let Some(ep) = self.db.episodes.iter_mut().rev().find(|e| e.closed_at.is_none()) {
                let within_gap = timestamp.saturating_sub(ep.last_activity_at) < EPISODE_INACTIVITY_GAP_SECS;
                let linked_task = active_task_id.is_some() && ep.active_task_id.as_deref() == active_task_id;
                let same_ctx = ep.channel == channel && ep.topic_key == topic_key;
                if within_gap && (same_ctx || linked_task) {
                    ep.last_activity_at = timestamp;
                    if ep.active_task_id.is_none() {
                        ep.active_task_id = active_task_id.map(str::to_owned);
                    }
                    let id = ep.episode_id.clone();
                    self.save_hot()?;
                    return Ok(id);
                }
                ep.closed_at = Some(timestamp);
            }
        } else if let Some(ep) = self.db.episodes.iter_mut().rev().find(|e| e.closed_at.is_none()) {
            ep.closed_at = Some(timestamp);
        }

        let episode_id = format!("ep-{:05}", self.db.next_episode_seq);
        self.db.next_episode_seq += 1;
        self.db.episodes.push(EpisodeRecord {
            episode_id: episode_id.clone(),
            channel: channel.to_owned(),
            topic_key: topic_key.to_owned(),
            active_task_id: active_task_id.map(str::to_owned),
            started_at: timestamp,
            last_activity_at: timestamp,
            closed_at: None,
            archived: false,
        });
        self.save_hot()?;
        Ok(episode_id)
    }

    // A restart may resume the same episode. Its hot turns retain their source IDs.
    pub(crate) fn next_turn_source(&self, episode: &str) -> String {
        let prefix = format!("{episode}-t");
        let last = self.db.active_turns.iter()
            .filter_map(|turn| turn.source_id.strip_prefix(&prefix)?.parse::<u64>().ok())
            .max().unwrap_or(0);
        format!("{prefix}{}", last + 1)
    }

    pub fn push_active_turn(&mut self, turn: ArchiveTurn) -> Result<(), MemoryError> {
        self.db.active_turns.push(turn);
        self.save_hot()
    }

    pub fn add_tool_blob(&mut self, blob: ToolBlobEntry) -> Result<(), MemoryError> {
        self.db.tool_blobs.push(blob);
        self.save_hot()
    }

    pub fn evict_expired(&mut self, now: u64) -> Result<EvictionReport, MemoryError> {
        let mut evicted_candidates = 0usize;
        let mut demoted_memories = 0usize;
        let mut expired_events = 0usize;

        let mut keep = Vec::with_capacity(self.db.records.len());
        for mut rec in self.db.records.drain(..) {
            if rec.status == MemoryStatus::Candidate && rec.valid_until.is_some_and(|exp| exp <= now) {
                evicted_candidates += 1;
                continue;
            }
            if rec.tier == MemoryTier::Ephemeral && rec.valid_until.is_some_and(|exp| exp <= now) {
                evicted_candidates += 1;
                continue;
            }
            if rec.tier == MemoryTier::Event && rec.valid_until.is_some_and(|vu| vu <= now) {
                if !rec.demoted { expired_events += 1; }
                rec.demoted = true;
            } else if rec.tier != MemoryTier::Pinned && effective_strength(&rec, now) < DEMOTE_THRESHOLD && !rec.demoted {
                rec.demoted = true;
                demoted_memories += 1;
            }
            keep.push(rec);
        }
        self.db.records = keep;

        let before_blobs = self.db.tool_blobs.len();
        self.db.tool_blobs.retain(|b| b.expires_at > now);
        let evicted_tool_blobs = before_blobs - self.db.tool_blobs.len();

        self.save_hot()?;
        Ok(EvictionReport { evicted_candidates, evicted_tool_blobs, demoted_memories, expired_events })
    }

    /// Plain retrieval takes `&self` — Rust enforces echo-chamber immunity (cannot mutate `strength`).
    pub fn recall(&self, q: &RetrievalQuery, now: u64) -> Vec<RetrievalHit> {
        let max_items = q.max_items.clamp(1, DEFAULT_RECALL_MAX_ITEMS);
        let max_chars = q.max_chars.clamp(1, DEFAULT_RECALL_MAX_CHARS);
        let q_tokens = hybrid_tokens(&q.query);

        let mut docs: Vec<(&MemoryRecord, bool, f32, Vec<String>)> = Vec::new();
        for rec in &self.db.records {
            if rec.scope != q.scope || rec.character_id != q.character_id { continue; }
            if let Some(ep) = q.episode_id.as_deref() {
                if rec.episode_id.as_deref() != Some(ep) { continue; }
            }
            if let Some(from) = q.time_from { if rec.t_ingested < from && rec.valid_from < from { continue; } }
            if let Some(to) = q.time_to { if rec.valid_from > to { continue; } }
            let h = normalized_claim_hash(rec.scope, &rec.character_id, &rec.subject, &rec.claim);
            if self.db.suppressed_hashes.contains(&h) { continue; }

            let expired_event = rec.tier == MemoryTier::Event && rec.valid_until.is_some_and(|vu| vu <= now);
            let expired_ephemeral = rec.tier == MemoryTier::Ephemeral && rec.valid_until.is_some_and(|vu| vu <= now);
            let expired_cand = rec.status == MemoryStatus::Candidate && rec.valid_until.is_some_and(|vu| vu <= now);
            let historical = rec.invalidated_at.is_some() || rec.demoted || expired_event;
            if expired_cand || expired_ephemeral || (historical && !q.include_historical) {
                continue;
            }
            let text = format!("{} {} {}", rec.subject, rec.claim, rec.space_item.as_deref().unwrap_or(""));
            docs.push((rec, historical, effective_strength(rec, now), hybrid_tokens(&text)));
        }

        if docs.is_empty() { return Vec::new(); }
        let n_docs = docs.len() as f32;
        let avg_len = (docs.iter().map(|(_, _, _, t)| t.len()).sum::<usize>() as f32 / n_docs).max(1.0);
        let mut df: HashMap<&str, usize> = HashMap::new();
        for (_, _, _, tokens) in &docs {
            let unique: BTreeSet<&str> = tokens.iter().map(String::as_str).collect();
            for tok in unique { *df.entry(tok).or_insert(0) += 1; }
        }

        let mut scored: Vec<RetrievalHit> = Vec::new();
        for (rec, historical, eff_str, tokens) in &docs {
            let mut tf: HashMap<&str, usize> = HashMap::new();
            for tok in tokens { *tf.entry(tok.as_str()).or_insert(0) += 1; }
            let doc_len = tokens.len() as f32;
            let mut score = 0.0f32;
            for qt in &q_tokens {
                if let Some(&freq) = tf.get(qt.as_str()) {
                    let f = freq as f32;
                    let doc_freq = *df.get(qt.as_str()).unwrap_or(&0) as f32;
                    let idf = ((n_docs - doc_freq + 0.5) / (doc_freq + 0.5) + 1.0).ln();
                    score += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (doc_len / avg_len)));
                }
            }
            if let Some(ent) = q.entity_hint.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                if rec.subject.contains(ent) || rec.claim.contains(ent) { score += 2.5; }
            }
            if let Some(item) = q.space_item_hint.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                if rec.space_item.as_deref() == Some(item) || rec.claim.contains(item) { score += 2.0; }
            }
            if score > 0.0 {
                if rec.status == MemoryStatus::Verified { score += 0.3; }
                scored.push(RetrievalHit {
                    memory_id: rec.id,
                    subject: rec.subject.clone(),
                    claim: rec.claim.clone(),
                    status: rec.status,
                    tier: rec.tier,
                    score,
                    effective_strength: *eff_str,
                    historical: *historical,
                    source_ids: rec.source_ids.clone(),
                });
            }
        }
        scored.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.memory_id.cmp(&b.memory_id)));

        let mut out = Vec::new();
        let mut used_chars = 0usize;
        for hit in scored.into_iter().take(max_items) {
            let cost = hit.subject.chars().count() + hit.claim.chars().count() + 8;
            if !out.is_empty() && used_chars + cost > max_chars { break; }
            used_chars += cost;
            out.push(hit);
        }
        out
    }

    pub fn archive_turns(&mut self, turns: &[ArchiveTurn]) -> Result<Vec<ArchivePointer>, MemoryError> {
        let Some(dir) = self.archive_dir() else {
            return Err(MemoryError::Io("cold archive requires filesystem root".into()));
        };
        let mut pointers = Vec::with_capacity(turns.len());
        for turn in turns {
            let vol_name = format!("{}.{}", month_key_from_unix(turn.timestamp), self.codec.extension());
            let line_offset = *self.db.archive_line_counts.get(&vol_name).unwrap_or(&0);
            let ptr = append_archive_record(&dir, self.codec.as_ref(), turn, line_offset)?;
            self.db.archive_line_counts.insert(vol_name, line_offset + 1);
            self.db.archive_index.push((turn.source_id.clone(), ptr.clone()));
            pointers.push(ptr);
        }
        self.save_hot()?;
        Ok(pointers)
    }

    pub fn retrieve_archived(&self, pointer: &ArchivePointer) -> Result<ArchiveTurn, MemoryError> {
        let Some(dir) = self.archive_dir() else {
            return Err(MemoryError::Io("cold archive requires filesystem root".into()));
        };
        Ok(read_archive_record(&dir, self.codec.as_ref(), pointer)?)
    }

    pub fn lookup_archive_by_source(&self, source_id: &str) -> Option<&ArchivePointer> {
        self.db.archive_index.iter().find(|(sid, _)| sid == source_id).map(|(_, p)| p)
    }

    /// Cursor-checkpointed, idempotent, preemptible Sleep-time consolidation.
    pub fn sleep_consolidate<F>(
        &mut self,
        now: u64,
        batch_size: usize,
        mut should_preempt: F,
    ) -> Result<SleepConsolidationReport, MemoryError>
    where
        F: FnMut() -> bool,
    {
        let step = batch_size.max(1);
        let mut memories_scanned = 0usize;
        let mut demoted_or_expired = 0usize;
        let mut evicted_ephemeral = 0usize;
        let mut episodes_archived = 0usize;
        let mut turns_rolled_to_cold = 0usize;
        self.db.sleep_cursor.last_run_at = now;

        // Close idle open episodes cleanly.
        for ep in &mut self.db.episodes {
            if ep.closed_at.is_none() && now.saturating_sub(ep.last_activity_at) >= EPISODE_INACTIVITY_GAP_SECS {
                ep.closed_at = Some(now);
            }
        }

        // Batch 1: memories bi-temporal expiration + differential decay.
        let mut idx = self.db.sleep_cursor.next_memory_idx;
        while idx < self.db.records.len() {
            let end = (idx + step).min(self.db.records.len());
            let mut drop_indices = Vec::new();
            for i in idx..end {
                memories_scanned += 1;
                let rec = &mut self.db.records[i];
                let expired_ephem = (rec.tier == MemoryTier::Ephemeral || rec.status == MemoryStatus::Candidate)
                    && rec.valid_until.is_some_and(|exp| exp <= now);
                if expired_ephem {
                    drop_indices.push(i);
                    continue;
                }
                if rec.tier == MemoryTier::Event && rec.valid_until.is_some_and(|vu| vu <= now) {
                    if !rec.demoted { demoted_or_expired += 1; }
                    rec.demoted = true;
                } else if rec.tier != MemoryTier::Pinned && effective_strength(rec, now) < DEMOTE_THRESHOLD && !rec.demoted {
                    rec.demoted = true;
                    demoted_or_expired += 1;
                }
            }
            let dropped_now = drop_indices.len();
            for i in drop_indices.into_iter().rev() {
                self.db.records.remove(i);
                evicted_ephemeral += 1;
            }
            idx = end.saturating_sub(dropped_now);
            self.db.sleep_cursor.next_memory_idx = idx;
            self.save_hot()?;
            if should_preempt() {
                return Ok(SleepConsolidationReport {
                    preempted: true, memories_scanned, demoted_or_expired, evicted_ephemeral,
                    episodes_archived, turns_rolled_to_cold, cursor_after: self.db.sleep_cursor.clone(),
                    hot_bytes_after: self.hot_bytes(),
                });
            }
        }

        // Batch 2: roll closed episodes' active turns into cold archive.
        let mut ep_idx = self.db.sleep_cursor.next_episode_idx;
        while ep_idx < self.db.episodes.len() {
            let end = (ep_idx + step).min(self.db.episodes.len());
            for i in ep_idx..end {
                let (ep_id, should_archive) = {
                    let ep = &self.db.episodes[i];
                    (ep.episode_id.clone(), ep.closed_at.is_some() && !ep.archived)
                };
                if should_archive {
                    let to_roll: Vec<_> = self
                        .db.active_turns
                        .iter()
                        .filter(|t| t.episode_id.as_deref() == Some(ep_id.as_str()))
                        .cloned()
                        .collect();
                    if !to_roll.is_empty() {
                        if self.archive_dir().is_none() {
                            continue;
                        }
                        self.archive_turns(&to_roll)?;
                        self.db.active_turns.retain(|t| t.episode_id.as_deref() != Some(ep_id.as_str()));
                        turns_rolled_to_cold += to_roll.len();
                    }
                    self.db.episodes[i].archived = true;
                    episodes_archived += 1;
                }
            }
            ep_idx = end;
            self.db.sleep_cursor.next_episode_idx = ep_idx;
            self.save_hot()?;
            if should_preempt() {
                return Ok(SleepConsolidationReport {
                    preempted: true, memories_scanned, demoted_or_expired, evicted_ephemeral,
                    episodes_archived, turns_rolled_to_cold, cursor_after: self.db.sleep_cursor.clone(),
                    hot_bytes_after: self.hot_bytes(),
                });
            }
        }

        self.db.tool_blobs.retain(|b| b.expires_at > now);
        self.db.sleep_cursor.next_memory_idx = 0;
        self.db.sleep_cursor.next_episode_idx = 0;
        self.db.sleep_cursor.last_completed_at = Some(now);
        self.save_hot()?;

        Ok(SleepConsolidationReport {
            preempted: false, memories_scanned, demoted_or_expired, evicted_ephemeral,
            episodes_archived, turns_rolled_to_cold, cursor_after: self.db.sleep_cursor.clone(),
            hot_bytes_after: self.hot_bytes(),
        })
    }

    pub fn compact_hot_store(&mut self, now: u64) -> Result<CompactStoreReport, MemoryError> {
        let hot_bytes_before = self.hot_bytes();
        let evicted = self.evict_expired(now)?;
        self.save_hot()?;
        let hot_bytes_after = self.hot_bytes();
        let verified_count = self.verified_count();
        let candidate_count = self.db.records.len().saturating_sub(verified_count);
        Ok(CompactStoreReport {
            hot_bytes_before, hot_bytes_after,
            evicted_candidates: evicted.evicted_candidates,
            evicted_tool_blobs: evicted.evicted_tool_blobs,
            verified_count, candidate_count,
            under_soft_limit: hot_bytes_after < HOT_STORE_SOFT_LIMIT_BYTES,
        })
    }
}

pub fn effective_strength(rec: &MemoryRecord, now: u64) -> f32 {
    if rec.tier == MemoryTier::Pinned { return 1.0; }
    let Some(half_life) = rec.half_life_secs else { return rec.strength; };
    if half_life == 0 { return 0.0; }
    let base_time = rec.last_reconsolidated_at.unwrap_or(rec.t_ingested);
    let dt = now.saturating_sub(base_time) as f64;
    (rec.strength as f64 * (0.5f64).powf(dt / half_life as f64)) as f32
}

fn should_promote(rec: &MemoryRecord, latest_kind: EvidenceKind, latest_confidence: f32) -> bool {
    if latest_kind.is_model_derived() { return false; }
    (latest_kind == EvidenceKind::OwnerStatement && latest_confidence >= EXPLICIT_PROMOTE_CONFIDENCE)
        || rec.non_model_source_ids.len() >= PROMOTE_MIN_DISTINCT_SOURCES
}

fn normalized_claim_hash(scope: MemoryScope, char_id: &str, subject: &str, claim: &str) -> String {
    let norm = format!(
        "{}|{}|{}|{}",
        scope.as_str(),
        char_id.trim().to_lowercase(),
        subject.trim().to_lowercase(),
        claim.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
    );
    format!("{:016x}", fnv1a_64(norm.as_bytes()))
}

fn is_noise_chatter(claim: &str) -> bool {
    let norm = claim.trim().trim_matches(|c: char| "。！!？?,.，、~～ ".contains(c)).to_lowercase();
    matches!(
        norm.as_str(),
        "" | "嗯" | "哦" | "啊" | "好" | "好的" | "收到" | "谢谢" | "哈哈" | "哈哈哈" | "在吗" | "ok" | "okay" | "hi" | "hello" | "lol"
    ) || norm.chars().count() < 2
}

fn contains_credential(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("sk-") || lower.contains("bearer ") || lower.contains("api_key=")
        || lower.contains("apikey=") || lower.contains("password=") || lower.contains("secret_key=")
}
