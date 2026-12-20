//! Three-layer Prefix-Cache-friendly context compiler with two-stage de-bloat:
//! - L1 deterministic batch micro-pruning (`>= 70% * W -> <= 55% * W`, KV-cache-safe hysteresis)
//! - L2 Codex-style hard-budget atomic compaction (`>= 90% * W -> floor((W - B - R) * 0.40)`)
//! - Traceable source-span lineage checks and atomic CAS rollback.

use crate::chat::estimate_tokens;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const LAYER0_MAX_TOKENS: usize = 300;
pub const DEFAULT_MEMORY_LIMIT: usize = 100;
pub const MICRO_PRUNE_TRIGGER_RATIO: f64 = 0.70;
pub const MICRO_PRUNE_TARGET_RATIO: f64 = 0.55;
pub const COMPACT_TRIGGER_RATIO: f64 = 0.90;
pub const COMPACT_INSTALL_RATIO: f64 = 0.40;
pub const DEFAULT_SUMMARY_RESERVE_BASE: usize = 2_048;
pub const DEFAULT_SUMMARY_RESERVE_MAX: usize = 6_144;
pub const CODEX_REFERENCE_WINDOW: usize = 131_072;
pub const DEFAULT_CODEX_RETAIN_BUDGET: usize = 20_000;

const RUNTIME_DIRECTIVE_OPEN: &str = "<runtime_directive>";
const RUNTIME_DIRECTIVE_CLOSE: &str = "</runtime_directive>";

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CoreIdentityCard {
    pub name: String,
    #[serde(default)]
    pub aliases: Vec<String>,
    pub positioning: String,
    pub voice_style: String,
    #[serde(default)]
    pub hard_boundaries: Vec<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct DiscreteDirective {
    pub scene: String,
    pub tier_label: String,
    pub mood_label: String,
    pub tone_hint: Option<String>,
    pub local_clock: String,
    pub activity_state: Option<String>,
    pub speaker_label: Option<String>,
    pub unreadable_media: Option<String>,
    #[serde(default)]
    pub recall_snippets: Vec<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CompiledContext {
    pub layer0_core: String,
    pub layer1_prefix: String,
    pub stripped_history: Vec<HistoryTurn>,
    pub layer2_directive: String,
    pub latest_user_message: String,
    pub estimated_layer0_tokens: usize,
    pub estimated_total_tokens: usize,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct HistoryTurn {
    pub source_id: String,
    pub role: String,
    pub content: String,
    pub revision: u64,
    #[serde(default)]
    pub incomplete: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlockKind {
    ToolOutput,
    VisionFrame,
    FileList,
    ThinkingBlock,
    Message,
}

impl BlockKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ToolOutput => "tool_output",
            Self::VisionFrame => "vision_frame",
            Self::FileList => "file_list",
            Self::ThinkingBlock => "thinking",
            Self::Message => "message",
        }
    }

    pub fn is_micro_prunable(self) -> bool {
        !matches!(self, Self::Message)
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct PrunableBlock {
    pub ref_id: String,
    pub kind: BlockKind,
    pub content: String,
    pub pair_id: Option<String>,
    pub pair_closed: bool,
    pub pinned: bool,
    #[serde(default)]
    pub cleared: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DebloatStage {
    None,
    L1BatchMicroPrune,
    L2AtomicCompaction,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MicroPruneReport {
    pub triggered: bool,
    pub before_tokens: usize,
    pub after_tokens: usize,
    pub trigger_tokens: usize,
    pub target_tokens: usize,
    pub cleared_count: usize,
    pub cleared_refs: Vec<String>,
    pub reached_target: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct SourceLineage {
    pub source_id: String,
    pub archive_vol: String,
    pub span: String,
    pub revision: u64,
    #[serde(default)]
    pub content_hash: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct GroundedSummaryItem {
    pub text: String,
    pub lineage: Vec<SourceLineage>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FinishReason {
    Stop,
    Length,
    Interrupted,
    Cancelled,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CompileError {
    Layer0TooLarge { tokens: usize, limit: usize },
    DynamicContentInLayer0(&'static str),
    MemoryLimitExceeded { count: usize, limit: usize },
    RawNumericScoreLeak(&'static str),
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CompactionError {
    InvalidWindow,
    FixedBudgetExceedsWindow { fixed_b: usize, reserve_r: usize, window_w: usize },
    IncompleteFinish(FinishReason),
    EmptySummary,
    RevisionMismatch { expected: u64, actual: u64 },
    SourceRevoked(String),
    UngroundedSummaryItem(String),
    LineageRevisionMismatch { source_id: String, expected: u64, actual: u64 },
    HistoryBudgetExceeded { actual_tokens: usize, cap_tokens: usize },
    TotalWindowExceeded { total_tokens: usize, window_w: usize },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct CompactionBudget {
    pub window_w: usize,
    pub fixed_b: usize,
    pub reserve_r: usize,
    pub micro_prune_trigger: usize,
    pub micro_prune_target: usize,
    pub trigger_tokens: usize,
    pub install_history_cap: usize,
    pub codex_retain_budget: usize,
}

impl CompactionBudget {
    pub fn compute(window_w: usize, fixed_b: usize, reserve_r: usize) -> Result<Self, CompactionError> {
        if window_w == 0 { return Err(CompactionError::InvalidWindow); }
        let non_history = fixed_b.checked_add(reserve_r).ok_or(CompactionError::InvalidWindow)?;
        if non_history >= window_w {
            return Err(CompactionError::FixedBudgetExceedsWindow { fixed_b, reserve_r, window_w });
        }
        let remaining = window_w - non_history;
        Ok(Self {
            window_w,
            fixed_b,
            reserve_r,
            micro_prune_trigger: ((window_w as f64) * MICRO_PRUNE_TRIGGER_RATIO).floor() as usize,
            micro_prune_target: ((window_w as f64) * MICRO_PRUNE_TARGET_RATIO).floor() as usize,
            trigger_tokens: ((window_w as f64) * COMPACT_TRIGGER_RATIO).floor() as usize,
            install_history_cap: ((remaining as f64) * COMPACT_INSTALL_RATIO).floor() as usize,
            codex_retain_budget: scaled_codex_retain_budget(window_w),
        })
    }

    pub fn should_micro_prune(&self, total_with_reserve: usize) -> bool {
        total_with_reserve >= self.micro_prune_trigger
    }

    pub fn should_compact(&self, input_tokens_with_reserve: usize) -> bool {
        input_tokens_with_reserve >= self.trigger_tokens
    }

    pub fn debloat_stage(&self, total_with_reserve: usize) -> DebloatStage {
        if total_with_reserve >= self.trigger_tokens {
            DebloatStage::L2AtomicCompaction
        } else if total_with_reserve >= self.micro_prune_trigger {
            DebloatStage::L1BatchMicroPrune
        } else {
            DebloatStage::None
        }
    }

    pub fn summary_reserve(&self, remaining_history_space: usize) -> usize {
        DEFAULT_SUMMARY_RESERVE_BASE.min(DEFAULT_SUMMARY_RESERVE_MAX).min(remaining_history_space)
    }
}

pub fn scaled_codex_retain_budget(window_w: usize) -> usize {
    if window_w >= CODEX_REFERENCE_WINDOW {
        return DEFAULT_CODEX_RETAIN_BUDGET;
    }
    ((window_w as u128 * DEFAULT_CODEX_RETAIN_BUDGET as u128) / CODEX_REFERENCE_WINDOW as u128) as usize
}

/// Deterministic zero-LLM L1 batch micro-pruning (`>= 70% * W -> <= 55% * W`).
/// Keeps latest `keep_latest_pairs_k` tool pairs, unclosed tool pairs, `Message` blocks,
/// and all `pinned` evidence (e.g., active `stomach` items).
pub fn batch_micro_prune(
    blocks: &mut [PrunableBlock],
    window_w: usize,
    fixed_b: usize,
    reserve_r: usize,
    keep_latest_pairs_k: usize,
) -> Result<MicroPruneReport, CompactionError> {
    let budget = CompactionBudget::compute(window_w, fixed_b, reserve_r)?;
    let block_tokens: usize = blocks.iter().map(|b| estimate_tokens(&b.content) + 4).sum();
    let before_tokens = fixed_b + reserve_r + block_tokens;

    if !budget.should_micro_prune(before_tokens) {
        return Ok(MicroPruneReport {
            triggered: false,
            before_tokens,
            after_tokens: before_tokens,
            trigger_tokens: budget.micro_prune_trigger,
            target_tokens: budget.micro_prune_target,
            cleared_count: 0,
            cleared_refs: Vec::new(),
            reached_target: true,
        });
    }

    // Collect the latest K distinct tool pair_ids to preserve intact.
    let mut protected_pairs = BTreeSet::new();
    for b in blocks.iter().rev() {
        if let Some(pid) = b.pair_id.as_deref() {
            if protected_pairs.len() < keep_latest_pairs_k {
                protected_pairs.insert(pid.to_owned());
            } else {
                break;
            }
        }
    }

    let mut current_tokens = before_tokens;
    let mut cleared_refs = Vec::new();
    for b in blocks.iter_mut() {
        if current_tokens <= budget.micro_prune_target {
            break;
        }
        if b.cleared || b.pinned || !b.kind.is_micro_prunable() {
            continue;
        }
        if let Some(pid) = b.pair_id.as_deref() {
            if !b.pair_closed || protected_pairs.contains(pid) {
                continue;
            }
        }
        let orig_bytes = b.content.len();
        let orig_tok = estimate_tokens(&b.content);
        let placeholder = format!("[cleared:{} ref_id={} bytes={}]", b.kind.as_str(), b.ref_id, orig_bytes);
        let new_tok = estimate_tokens(&placeholder);
        if new_tok < orig_tok {
            b.content = placeholder;
            b.cleared = true;
            current_tokens = current_tokens.saturating_sub(orig_tok - new_tok);
            cleared_refs.push(b.ref_id.clone());
        }
    }

    Ok(MicroPruneReport {
        triggered: true,
        before_tokens,
        after_tokens: current_tokens,
        trigger_tokens: budget.micro_prune_trigger,
        target_tokens: budget.micro_prune_target,
        cleared_count: cleared_refs.len(),
        cleared_refs,
        reached_target: current_tokens <= budget.micro_prune_target,
    })
}

pub fn compile_layer0(card: &CoreIdentityCard) -> Result<String, CompileError> {
    check_no_dynamic_layer0_content(&card.name)?;
    for alias in &card.aliases { check_no_dynamic_layer0_content(alias)?; }
    check_no_dynamic_layer0_content(&card.positioning)?;
    check_no_dynamic_layer0_content(&card.voice_style)?;
    for boundary in &card.hard_boundaries { check_no_dynamic_layer0_content(boundary)?; }

    let mut lines = vec![format!("角色: {}", card.name.trim())];
    if !card.aliases.is_empty() {
        lines.push(format!("别名: {}", card.aliases.iter().map(|s| s.trim()).collect::<Vec<_>>().join("、")));
    }
    lines.push(format!("定位: {}", card.positioning.trim()));
    lines.push(format!("声线: {}", card.voice_style.trim()));
    for boundary in card.hard_boundaries.iter().take(3) {
        let trimmed = boundary.trim();
        if !trimmed.is_empty() { lines.push(format!("边界: {trimmed}")); }
    }
    let compiled = lines.join("\n");
    let tokens = estimate_tokens(&compiled);
    if tokens >= LAYER0_MAX_TOKENS {
        return Err(CompileError::Layer0TooLarge { tokens, limit: LAYER0_MAX_TOKENS });
    }
    Ok(compiled)
}

fn check_no_dynamic_layer0_content(text: &str) -> Result<(), CompileError> {
    let lower = text.to_lowercase();
    for (needle, label) in [
        (RUNTIME_DIRECTIVE_OPEN, "runtime_directive"),
        ("local_clock", "local_clock"),
        ("activity_state", "activity_state"),
        ("operating_account", "operating_account"),
        ("forbidden_words", "forbidden_words"),
        ("禁止词表", "forbidden_words"),
        ("禁用词表", "forbidden_words"),
    ] {
        if lower.contains(needle) { return Err(CompileError::DynamicContentInLayer0(label)); }
    }
    if contains_clock_pattern(text) {
        return Err(CompileError::DynamicContentInLayer0("clock_timestamp"));
    }
    Ok(())
}

fn contains_clock_pattern(text: &str) -> bool {
    let b = text.as_bytes();
    if b.len() >= 5 {
        for i in 0..=b.len() - 5 {
            if b[i].is_ascii_digit() && b[i + 1].is_ascii_digit() && b[i + 2] == b':'
                && b[i + 3].is_ascii_digit() && b[i + 4].is_ascii_digit()
                && ((b[i] - b'0') * 10 + (b[i + 1] - b'0')) <= 23
                && ((b[i + 3] - b'0') * 10 + (b[i + 4] - b'0')) <= 59
            {
                return true;
            }
        }
    }
    if b.len() >= 10 {
        for i in 0..=b.len() - 10 {
            if b[i..i + 4].iter().all(u8::is_ascii_digit) && b[i + 4] == b'-'
                && b[i + 5..i + 7].iter().all(u8::is_ascii_digit) && b[i + 7] == b'-'
                && b[i + 8..i + 10].iter().all(u8::is_ascii_digit)
            {
                return true;
            }
        }
    }
    false
}

pub fn compile_layer1(scene_skill: &str, verified_memories: &[String], base_material: Option<&str>) -> Result<String, CompileError> {
    if verified_memories.len() > DEFAULT_MEMORY_LIMIT {
        return Err(CompileError::MemoryLimitExceeded { count: verified_memories.len(), limit: DEFAULT_MEMORY_LIMIT });
    }
    let mut parts = Vec::new();
    let skill = scene_skill.trim();
    if !skill.is_empty() { parts.push(format!("[scene_skill]\n{skill}")); }
    if !verified_memories.is_empty() {
        let mut lines = vec!["[verified_memories]".to_owned()];
        for m in verified_memories {
            let trimmed = strip_runtime_directives(m);
            if !trimmed.is_empty() { lines.push(format!("- {trimmed}")); }
        }
        parts.push(lines.join("\n"));
    }
    if let Some(base) = base_material.map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(format!("[base_context]\n{}", strip_runtime_directives(base)));
    }
    Ok(parts.join("\n\n"))
}

pub fn strip_runtime_directives(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find(RUNTIME_DIRECTIVE_OPEN) {
        out.push_str(&rest[..start]);
        let after = &rest[start + RUNTIME_DIRECTIVE_OPEN.len()..];
        if let Some(end) = after.find(RUNTIME_DIRECTIVE_CLOSE) {
            rest = &after[end + RUNTIME_DIRECTIVE_CLOSE.len()..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out.trim().to_owned()
}

pub fn compile_layer2_directive(d: &DiscreteDirective) -> Result<String, CompileError> {
    let mut lines = vec![
        RUNTIME_DIRECTIVE_OPEN.to_owned(),
        format!("场景: {} | 关系阶段: {} | 状态: {}", d.scene.trim(), d.tier_label.trim(), d.mood_label.trim()),
        format!("本地时间: {}", d.local_clock.trim()),
    ];
    if let Some(speaker) = d.speaker_label.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        lines.push(format!("发言人: {speaker}"));
    }
    if let Some(act) = d.activity_state.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        lines.push(format!("近期活动: {act}"));
    }
    if let Some(hint) = d.tone_hint.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        check_no_raw_scores(hint)?;
        lines.push(format!("语气提示: {hint}"));
    }
    if let Some(media) = d.unreadable_media.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        lines.push(format!("不可读媒体: {media}"));
    }
    for snippet in &d.recall_snippets {
        let cleaned = strip_runtime_directives(snippet);
        if !cleaned.is_empty() {
            check_no_raw_scores(&cleaned)?;
            lines.push(format!("[recall] {cleaned}"));
        }
    }
    lines.push(RUNTIME_DIRECTIVE_CLOSE.to_owned());
    Ok(lines.join("\n"))
}

fn check_no_raw_scores(text: &str) -> Result<(), CompileError> {
    let lower = text.to_lowercase();
    for key in ["affinity", "valence", "arousal", "annoyance", "trust=", "friction=", "familiarity="] {
        if lower.contains(key) {
            return Err(CompileError::RawNumericScoreLeak(match key {
                "affinity" => "affinity",
                "valence" => "valence",
                "arousal" => "arousal",
                "annoyance" => "annoyance",
                "trust=" => "trust",
                "friction=" => "friction",
                _ => "familiarity",
            }));
        }
    }
    Ok(())
}

pub fn compile_prompt(
    card: &CoreIdentityCard,
    scene_skill: &str,
    verified_memories: &[String],
    base_material: Option<&str>,
    history: &[HistoryTurn],
    directive: &DiscreteDirective,
    latest_user_message: &str,
) -> Result<CompiledContext, CompileError> {
    let layer0_core = compile_layer0(card)?;
    let layer1_prefix = compile_layer1(scene_skill, verified_memories, base_material)?;
    let stripped_history: Vec<HistoryTurn> = history
        .iter()
        .map(|turn| HistoryTurn { content: strip_runtime_directives(&turn.content), ..turn.clone() })
        .filter(|turn| !turn.content.is_empty())
        .collect();
    let layer2_directive = compile_layer2_directive(directive)?;
    let clean_user = strip_runtime_directives(latest_user_message);
    let estimated_layer0_tokens = estimate_tokens(&layer0_core);
    let hist_tok: usize = stripped_history.iter().map(|t| estimate_tokens(&t.content) + 4).sum();
    let estimated_total_tokens = estimated_layer0_tokens
        + estimate_tokens(&layer1_prefix) + hist_tok
        + estimate_tokens(&layer2_directive) + estimate_tokens(&clean_user) + 4;
    Ok(CompiledContext {
        layer0_core, layer1_prefix, stripped_history, layer2_directive,
        latest_user_message: clean_user, estimated_layer0_tokens, estimated_total_tokens,
    })
}

pub fn truncate_middle_utf8(text: &str, max_tokens: usize) -> (String, bool) {
    let total_tokens = estimate_tokens(text);
    if total_tokens <= max_tokens || text.is_empty() { return (text.to_owned(), false); }
    if max_tokens == 0 { return (format!("…{total_tokens} tokens truncated…"), true); }
    let chars: Vec<char> = text.chars().collect();
    let half = max_tokens / 2;
    let (mut head, mut hi) = (String::new(), 0);
    while hi < chars.len() {
        head.push(chars[hi]);
        hi += 1;
        if estimate_tokens(&head) >= half { break; }
    }
    let (mut tail_chars, mut ti, mut tail_tok) = (Vec::new(), chars.len(), 0usize);
    while ti > hi {
        ti -= 1;
        let ch = chars[ti];
        tail_chars.push(ch);
        tail_tok += if ch.is_ascii() { 1 } else { 2 };
        if tail_tok / 2 >= half { break; }
    }
    tail_chars.reverse();
    let tail: String = tail_chars.into_iter().collect();
    let dropped = total_tokens.saturating_sub(estimate_tokens(&head) + estimate_tokens(&tail)).max(1);
    (format!("{head}…{dropped} tokens truncated…{tail}"), true)
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CompactionCandidateTicket {
    pub window_key: String,
    pub expected_revision: u64,
    pub expected_turn_count: usize,
    pub expected_source_ids: Vec<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InstallReport {
    pub compaction_gen: u32,
    pub new_revision: u64,
    pub installed_history_tokens: usize,
    pub install_history_cap: usize,
    pub summary_item_count: usize,
    pub retained_turn_count: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ContextWindow {
    pub window_key: String,
    pub revision: u64,
    pub compaction_gen: u32,
    pub summary_items: Vec<GroundedSummaryItem>,
    pub turns: Vec<HistoryTurn>,
    pub revoked_sources: BTreeSet<String>,
    pub last_installed_history_tokens: usize,
}

impl ContextWindow {
    pub fn new(window_key: impl Into<String>) -> Self {
        Self {
            window_key: window_key.into(),
            revision: 1,
            compaction_gen: 0,
            summary_items: Vec::new(),
            turns: Vec::new(),
            revoked_sources: BTreeSet::new(),
            last_installed_history_tokens: 0,
        }
    }

    pub fn push_turn(&mut self, turn: HistoryTurn) {
        self.turns.push(HistoryTurn { content: strip_runtime_directives(&turn.content), ..turn });
        self.revision += 1;
    }

    pub fn revoke_source(&mut self, source_id: &str) {
        self.revoked_sources.insert(source_id.to_owned());
        self.revision += 1;
    }

    pub fn known_source_revisions(&self) -> BTreeMap<String, u64> {
        let mut map = BTreeMap::new();
        for item in &self.summary_items {
            for l in &item.lineage { map.entry(l.source_id.clone()).or_insert(l.revision); }
        }
        for t in &self.turns { map.insert(t.source_id.clone(), t.revision); }
        map
    }

    pub fn prepare_candidate(&self) -> CompactionCandidateTicket {
        CompactionCandidateTicket {
            window_key: self.window_key.clone(),
            expected_revision: self.revision,
            expected_turn_count: self.turns.len(),
            expected_source_ids: self.turns.iter().map(|t| t.source_id.clone()).collect(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn install_compacted(
        &mut self,
        ticket: &CompactionCandidateTicket,
        finish_reason: FinishReason,
        items: Vec<GroundedSummaryItem>,
        retained_tail: Vec<HistoryTurn>,
        known_sources: &BTreeMap<String, u64>,
        window_w: usize,
        fixed_b: usize,
        reserve_r: usize,
    ) -> Result<InstallReport, CompactionError> {
        if finish_reason != FinishReason::Stop { return Err(CompactionError::IncompleteFinish(finish_reason)); }
        if self.window_key != ticket.window_key || self.revision != ticket.expected_revision {
            return Err(CompactionError::RevisionMismatch { expected: ticket.expected_revision, actual: self.revision });
        }
        if items.is_empty() || items.iter().all(|i| i.text.trim().is_empty()) {
            return Err(CompactionError::EmptySummary);
        }
        let budget = CompactionBudget::compute(window_w, fixed_b, reserve_r)?;
        for item in &items {
            validate_summary_item(item, &self.revoked_sources, known_sources)?;
        }
        let stripped_tail: Vec<HistoryTurn> = retained_tail
            .into_iter()
            .map(|t| HistoryTurn { content: strip_runtime_directives(&t.content), ..t })
            .collect();
        for t in &stripped_tail {
            if self.revoked_sources.contains(&t.source_id) {
                return Err(CompactionError::SourceRevoked(t.source_id.clone()));
            }
        }
        let history_tokens = estimate_history_tokens(&items, &stripped_tail);
        if history_tokens > budget.install_history_cap {
            return Err(CompactionError::HistoryBudgetExceeded { actual_tokens: history_tokens, cap_tokens: budget.install_history_cap });
        }
        let total = fixed_b + history_tokens + reserve_r;
        if total > budget.window_w {
            return Err(CompactionError::TotalWindowExceeded { total_tokens: total, window_w: budget.window_w });
        }
        self.summary_items = items;
        self.turns = stripped_tail;
        self.compaction_gen += 1;
        self.revision += 1;
        self.last_installed_history_tokens = history_tokens;
        Ok(InstallReport {
            compaction_gen: self.compaction_gen,
            new_revision: self.revision,
            installed_history_tokens: history_tokens,
            install_history_cap: budget.install_history_cap,
            summary_item_count: self.summary_items.len(),
            retained_turn_count: self.turns.len(),
        })
    }
}

pub fn validate_summary_item(
    item: &GroundedSummaryItem,
    revoked_sources: &BTreeSet<String>,
    known_sources: &BTreeMap<String, u64>,
) -> Result<(), CompactionError> {
    if item.text.trim().is_empty() { return Err(CompactionError::EmptySummary); }
    if item.lineage.is_empty() { return Err(CompactionError::UngroundedSummaryItem(item.text.clone())); }
    for l in &item.lineage {
        if l.source_id.trim().is_empty() || l.archive_vol.trim().is_empty() || l.span.trim().is_empty() || l.revision == 0 {
            return Err(CompactionError::UngroundedSummaryItem(item.text.clone()));
        }
        if revoked_sources.contains(&l.source_id) { return Err(CompactionError::SourceRevoked(l.source_id.clone())); }
        let Some(&expected_rev) = known_sources.get(&l.source_id) else {
            return Err(CompactionError::UngroundedSummaryItem(item.text.clone()));
        };
        if expected_rev != l.revision {
            return Err(CompactionError::LineageRevisionMismatch { source_id: l.source_id.clone(), expected: expected_rev, actual: l.revision });
        }
    }
    Ok(())
}

fn estimate_history_tokens(summary_items: &[GroundedSummaryItem], turns: &[HistoryTurn]) -> usize {
    let summary_tok: usize = summary_items.iter().map(|i| estimate_tokens(&i.text) + i.lineage.len() * 6 + 4).sum();
    let turns_tok: usize = turns.iter().map(|t| estimate_tokens(&t.content) + 4).sum();
    summary_tok + turns_tok
}
