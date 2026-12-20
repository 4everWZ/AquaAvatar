export const CONTEXT_CONTRACT_VERSION = 1;

export const DEFAULT_MEMORY_LIMIT = 100;
export const MICRO_PRUNE_TRIGGER_RATIO = 0.7;
export const MICRO_PRUNE_TARGET_RATIO = 0.55;
export const COMPACT_TRIGGER_RATIO = 0.9;
export const COMPACT_INSTALL_RATIO = 0.4;
export const LAYER0_MAX_TOKENS = 300;
export const HOT_DB_SOFT_LIMIT_BYTES = 20 * 1024 * 1024;
export const ARCHIVE_DIR_RELATIVE = '.local/archive';
export const DEMOTE_STRENGTH_THRESHOLD = 0.15;
export const EPISODE_INACTIVITY_GAP_MS = 30 * 60 * 1000;
export const LONG_HORIZON_MIN_CASES = 50;

export const MEMORY_STATUSES = Object.freeze(['candidate', 'verified', 'tombstone']);
export const MEMORY_TIERS = Object.freeze(['pinned', 'trait', 'project', 'event', 'ephemeral']);
export const TIER_HALF_LIFE_DAYS = Object.freeze({
  pinned: null,
  trait: 180,
  project: 30,
  event: null,
  ephemeral: 1,
});
export const MEMORY_ORIGINS = Object.freeze([
  'owner_explicit',
  'multi_source_corroborated',
  'observation',
  'model_summary',
  'assistant_output',
]);
export const SELF_PROMOTING_ORIGINS = Object.freeze(['model_summary', 'assistant_output']);

const NON_EMPTY_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,191}$/;
const ARCHIVE_VOL_PATTERN = /^\d{4}-\d{2}\.jsonl(\.(zst|gz|aqz))?$/;
const CLEARED_KIND_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireNonNegInt(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative safe integer.`);
  }
  return value;
}

function requireNullableNonNegInt(value, field) {
  if (value === null || value === undefined) return null;
  return requireNonNegInt(value, field);
}

function requireId(value, field) {
  if (typeof value !== 'string' || !NON_EMPTY_ID.test(value)) {
    throw new TypeError(`${field} must be a stable non-empty identifier.`);
  }
  return value;
}

/**
 * Computes two-stage de-bloat thresholds:
 * - L1 hysteresis batch micro-pruning: trigger at 70% * W, target <= 55% * W (KV-cache safe).
 * - L2 Codex-style hard-budget atomic compaction: trigger at 90% * W, install floor((W - B - R) * 0.40).
 */
export function computeCompactionBudget({ windowTokens, baseTokens = 0, reserveTokens = 0, usedTokens } = {}) {
  const W = requireNonNegInt(windowTokens, 'windowTokens');
  if (W === 0) {
    throw new RangeError('windowTokens must be > 0.');
  }
  const B = requireNonNegInt(baseTokens, 'baseTokens');
  const R = requireNonNegInt(reserveTokens, 'reserveTokens');
  const microPruneTriggerTokens = Math.floor(W * MICRO_PRUNE_TRIGGER_RATIO);
  const microPruneTargetTokens = Math.floor(W * MICRO_PRUNE_TARGET_RATIO);
  const triggerTokens = Math.floor(W * COMPACT_TRIGGER_RATIO);
  const available = Math.max(0, W - B - R);
  const installBudgetTokens = Math.floor(available * COMPACT_INSTALL_RATIO);
  const result = {
    windowTokens: W,
    baseTokens: B,
    reserveTokens: R,
    microPruneTriggerTokens,
    microPruneTargetTokens,
    triggerTokens,
    installBudgetTokens,
  };
  if (usedTokens !== undefined) {
    const used = requireNonNegInt(usedTokens, 'usedTokens');
    result.usedTokens = used;
    result.needsMicroPrune = used >= microPruneTriggerTokens;
    result.needsCompaction = used >= triggerTokens;
    result.deBloatStage = used >= triggerTokens
      ? 'compact'
      : (used >= microPruneTriggerTokens ? 'micro_prune' : 'none');
  }
  return Object.freeze(result);
}

/**
 * Formats the traceable placeholder left behind by L1 batch micro-pruning.
 */
export function formatClearedPlaceholder({ kind, refId, bytes }) {
  if (typeof kind !== 'string' || !CLEARED_KIND_PATTERN.test(kind)) {
    throw new TypeError('Cleared placeholder kind must match /^[a-z][a-z0-9_]{0,31}$/.');
  }
  const ref = requireId(refId, 'refId');
  const size = requireNonNegInt(bytes, 'bytes');
  return `[cleared:${kind} ref_id=${ref} bytes=${size}]`;
}

export function validateSourceLineage(lineage) {
  if (!isPlainObject(lineage)) {
    throw new TypeError('Source lineage must be an object.');
  }
  const { source_id, archive_vol, span, revision } = lineage;
  requireId(source_id, 'lineage.source_id');
  if (typeof archive_vol !== 'string' || (archive_vol !== 'hot' && !ARCHIVE_VOL_PATTERN.test(archive_vol))) {
    throw new TypeError('lineage.archive_vol must be "hot" or "YYYY-MM.jsonl[.zst|.gz|.aqz]".');
  }
  if (!isPlainObject(span)) {
    throw new TypeError('lineage.span must be an object with { start, end }.');
  }
  const start = requireNonNegInt(span.start, 'lineage.span.start');
  const end = requireNonNegInt(span.end, 'lineage.span.end');
  if (end < start) {
    throw new RangeError('lineage.span.end must be >= lineage.span.start.');
  }
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new RangeError('lineage.revision must be a positive safe integer.');
  }
  return Object.freeze({
    source_id,
    archive_vol,
    span: Object.freeze({ start, end }),
    revision,
  });
}

export function validateBiTemporalValidity(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('BiTemporal validity must be an object.');
  }
  const t_ingested = requireNonNegInt(input.t_ingested, 't_ingested');
  const valid_from = requireNonNegInt(input.valid_from, 'valid_from');
  const valid_until = requireNullableNonNegInt(input.valid_until, 'valid_until');
  const invalidated_at = requireNullableNonNegInt(input.invalidated_at, 'invalidated_at');
  if (valid_until !== null && valid_until < valid_from) {
    throw new RangeError('valid_until must be >= valid_from.');
  }
  return Object.freeze({ t_ingested, valid_from, valid_until, invalidated_at });
}

export function validateEntityEdge(edge) {
  if (!isPlainObject(edge)) {
    throw new TypeError('EntityEdge must be an object.');
  }
  const edge_id = requireId(edge.edge_id, 'EntityEdge.edge_id');
  const src_entity = requireId(edge.src_entity, 'EntityEdge.src_entity');
  const dst_entity = requireId(edge.dst_entity, 'EntityEdge.dst_entity');
  const source_id = requireId(edge.source_id, 'EntityEdge.source_id');
  if (typeof edge.relation !== 'string' || !edge.relation.trim()) {
    throw new TypeError('EntityEdge.relation must be a non-empty string.');
  }
  const bitemporal = validateBiTemporalValidity(edge);
  return Object.freeze({
    edge_id,
    src_entity,
    relation: edge.relation.trim(),
    dst_entity,
    source_id,
    ...bitemporal,
  });
}

/**
 * Exponential decay matching tier-specific half-lives (FadeMem / REALM).
 * `pinned` never decays; `event` uses `valid_until` expiration rather than decay.
 */
export function decayMemoryStrength({ tier, strength, elapsedDays }) {
  if (!MEMORY_TIERS.includes(tier)) {
    throw new TypeError(`Invalid memory tier: ${String(tier)}.`);
  }
  if (typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0 || strength > 1) {
    throw new RangeError('strength must be within [0, 1].');
  }
  if (typeof elapsedDays !== 'number' || !Number.isFinite(elapsedDays) || elapsedDays < 0) {
    throw new RangeError('elapsedDays must be a non-negative finite number.');
  }
  const halfLife = TIER_HALF_LIFE_DAYS[tier];
  if (halfLife === null) return strength;
  return strength * (2 ** (-elapsedDays / halfLife));
}

/**
 * Segments turns into episodes by inactivity (>=30m), explicit topic boundary,
 * or channel switch ONLY when no active shared task/stomach item links them.
 */
export function shouldSegmentEpisode({
  gapMs = 0,
  topicChanged = false,
  channelChanged = false,
  hasSharedActiveTask = false,
} = {}) {
  if (typeof gapMs !== 'number' || !Number.isFinite(gapMs) || gapMs < 0) {
    throw new RangeError('gapMs must be a non-negative finite number.');
  }
  if (gapMs >= EPISODE_INACTIVITY_GAP_MS) return true;
  if (topicChanged) return true;
  if (channelChanged && !hasSharedActiveTask) return true;
  return false;
}

export function validateMemoryRecord(record) {
  if (!isPlainObject(record)) {
    throw new TypeError('MemoryRecord must be an object.');
  }
  const id = requireId(record.id, 'MemoryRecord.id');
  const status = record.status;
  if (!MEMORY_STATUSES.includes(status)) {
    throw new TypeError(`Invalid MemoryRecord.status: ${status}.`);
  }
  const origin = record.origin;
  if (!MEMORY_ORIGINS.includes(origin)) {
    throw new TypeError(`Invalid MemoryRecord.origin: ${origin}.`);
  }
  if (status === 'verified' && SELF_PROMOTING_ORIGINS.includes(origin)) {
    throw new TypeError(`MemoryRecord origin "${origin}" cannot self-promote to verified.`);
  }
  if (typeof record.text !== 'string') {
    throw new TypeError('MemoryRecord.text must be a string.');
  }
  if (status !== 'tombstone' && !record.text.trim()) {
    throw new TypeError('Active MemoryRecord.text must not be empty.');
  }
  const lineage = validateSourceLineage(record.lineage);
  const result = { id, status, origin, text: record.text, lineage };

  if (record.tier !== undefined) {
    if (!MEMORY_TIERS.includes(record.tier)) {
      throw new TypeError(`Invalid MemoryRecord.tier: ${String(record.tier)}.`);
    }
    result.tier = record.tier;
  }
  if (record.strength !== undefined) {
    if (typeof record.strength !== 'number' || !Number.isFinite(record.strength) || record.strength < 0 || record.strength > 1) {
      throw new RangeError('MemoryRecord.strength must be within [0, 1].');
    }
    result.strength = record.strength;
  }
  if (record.episode_id !== undefined) {
    result.episode_id = requireId(record.episode_id, 'MemoryRecord.episode_id');
  }
  if (record.t_ingested !== undefined || record.valid_from !== undefined) {
    Object.assign(result, validateBiTemporalValidity(record));
  }
  return Object.freeze(result);
}
