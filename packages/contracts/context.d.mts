export const CONTEXT_CONTRACT_VERSION: 1;
export const DEFAULT_MEMORY_LIMIT: 100;
export const MICRO_PRUNE_TRIGGER_RATIO: 0.7;
export const MICRO_PRUNE_TARGET_RATIO: 0.55;
export const COMPACT_TRIGGER_RATIO: 0.9;
export const COMPACT_INSTALL_RATIO: 0.4;
export const LAYER0_MAX_TOKENS: 300;
export const HOT_DB_SOFT_LIMIT_BYTES: number;
export const ARCHIVE_DIR_RELATIVE: '.local/archive';
export const DEMOTE_STRENGTH_THRESHOLD: 0.15;
export const EPISODE_INACTIVITY_GAP_MS: number;
export const LONG_HORIZON_MIN_CASES: 50;

export type MemoryStatus = 'candidate' | 'verified' | 'tombstone';
export type MemoryTier = 'pinned' | 'trait' | 'project' | 'event' | 'ephemeral';
export type DeBloatStage = 'none' | 'micro_prune' | 'compact';
export type MemoryOrigin =
  | 'owner_explicit'
  | 'multi_source_corroborated'
  | 'observation'
  | 'model_summary'
  | 'assistant_output';

export const MEMORY_STATUSES: readonly MemoryStatus[];
export const MEMORY_TIERS: readonly MemoryTier[];
export const TIER_HALF_LIFE_DAYS: Readonly<Record<MemoryTier, number | null>>;
export const MEMORY_ORIGINS: readonly MemoryOrigin[];
export const SELF_PROMOTING_ORIGINS: readonly ('model_summary' | 'assistant_output')[];

export interface CompactionBudgetInput {
  readonly windowTokens: number;
  readonly baseTokens?: number;
  readonly reserveTokens?: number;
  readonly usedTokens?: number;
}

export interface CompactionBudget {
  readonly windowTokens: number;
  readonly baseTokens: number;
  readonly reserveTokens: number;
  readonly microPruneTriggerTokens: number;
  readonly microPruneTargetTokens: number;
  readonly triggerTokens: number;
  readonly installBudgetTokens: number;
  readonly usedTokens?: number;
  readonly needsMicroPrune?: boolean;
  readonly needsCompaction?: boolean;
  readonly deBloatStage?: DeBloatStage;
}

export interface SourceLineage {
  readonly source_id: string;
  readonly archive_vol: string;
  readonly span: Readonly<{ start: number; end: number }>;
  readonly revision: number;
}

export interface BiTemporalValidity {
  readonly t_ingested: number;
  readonly valid_from: number;
  readonly valid_until: number | null;
  readonly invalidated_at: number | null;
}

export interface EntityEdge extends BiTemporalValidity {
  readonly edge_id: string;
  readonly src_entity: string;
  readonly relation: string;
  readonly dst_entity: string;
  readonly source_id: string;
}

export interface MemoryRecord {
  readonly id: string;
  readonly status: MemoryStatus;
  readonly origin: MemoryOrigin;
  readonly text: string;
  readonly lineage: SourceLineage;
  readonly tier?: MemoryTier;
  readonly strength?: number;
  readonly episode_id?: string;
  readonly t_ingested?: number;
  readonly valid_from?: number;
  readonly valid_until?: number | null;
  readonly invalidated_at?: number | null;
}

export function computeCompactionBudget(input: CompactionBudgetInput): Readonly<CompactionBudget>;
export function formatClearedPlaceholder(input: { kind: string; refId: string; bytes: number }): string;
export function validateSourceLineage(lineage: SourceLineage): Readonly<SourceLineage>;
export function validateBiTemporalValidity(input: {
  t_ingested: number;
  valid_from: number;
  valid_until?: number | null;
  invalidated_at?: number | null;
}): Readonly<BiTemporalValidity>;
export function validateEntityEdge(edge: {
  edge_id: string;
  src_entity: string;
  relation: string;
  dst_entity: string;
  source_id: string;
  t_ingested: number;
  valid_from: number;
  valid_until?: number | null;
  invalidated_at?: number | null;
}): Readonly<EntityEdge>;
export function decayMemoryStrength(input: { tier: MemoryTier; strength: number; elapsedDays: number }): number;
export function shouldSegmentEpisode(input?: {
  gapMs?: number;
  topicChanged?: boolean;
  channelChanged?: boolean;
  hasSharedActiveTask?: boolean;
}): boolean;
export function validateMemoryRecord(record: MemoryRecord): Readonly<MemoryRecord>;
