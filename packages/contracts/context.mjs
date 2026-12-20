export const CONTEXT_CONTRACT_VERSION = 1;

export const DEFAULT_MEMORY_LIMIT = 100;
export const COMPACT_TRIGGER_RATIO = 0.9;
export const COMPACT_INSTALL_RATIO = 0.4;
export const LAYER0_MAX_TOKENS = 300;
export const HOT_DB_SOFT_LIMIT_BYTES = 20 * 1024 * 1024;
export const ARCHIVE_DIR_RELATIVE = '.local/archive';

export const MEMORY_STATUSES = Object.freeze(['candidate', 'verified', 'tombstone']);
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

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireNonNegInt(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative safe integer.`);
  }
  return value;
}

/**
 * Computes the Codex-style hard-budget compaction trigger and atomic install budget.
 * Never truncates by fixed turn count; always budgets against model-reported window W.
 */
export function computeCompactionBudget({ windowTokens, baseTokens = 0, reserveTokens = 0, usedTokens } = {}) {
  const W = requireNonNegInt(windowTokens, 'windowTokens');
  if (W === 0) {
    throw new RangeError('windowTokens must be > 0.');
  }
  const B = requireNonNegInt(baseTokens, 'baseTokens');
  const R = requireNonNegInt(reserveTokens, 'reserveTokens');
  const triggerTokens = Math.floor(W * COMPACT_TRIGGER_RATIO);
  const available = Math.max(0, W - B - R);
  const installBudgetTokens = Math.floor(available * COMPACT_INSTALL_RATIO);
  const result = {
    windowTokens: W,
    baseTokens: B,
    reserveTokens: R,
    triggerTokens,
    installBudgetTokens,
  };
  if (usedTokens !== undefined) {
    const used = requireNonNegInt(usedTokens, 'usedTokens');
    result.usedTokens = used;
    result.needsCompaction = used >= triggerTokens;
  }
  return Object.freeze(result);
}

export function validateSourceLineage(lineage) {
  if (!isPlainObject(lineage)) {
    throw new TypeError('Source lineage must be an object.');
  }
  const { source_id, archive_vol, span, revision } = lineage;
  if (typeof source_id !== 'string' || !NON_EMPTY_ID.test(source_id)) {
    throw new TypeError('lineage.source_id must be a stable non-empty identifier.');
  }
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

export function validateMemoryRecord(record) {
  if (!isPlainObject(record)) {
    throw new TypeError('MemoryRecord must be an object.');
  }
  const id = record.id;
  if (typeof id !== 'string' || !NON_EMPTY_ID.test(id)) {
    throw new TypeError('MemoryRecord.id must be a stable non-empty identifier.');
  }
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
  return Object.freeze({
    id,
    status,
    origin,
    text: record.text,
    lineage,
  });
}
