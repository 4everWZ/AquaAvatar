export const CONTEXT_CONTRACT_VERSION: 1;
export const DEFAULT_MEMORY_LIMIT: 100;
export const COMPACT_TRIGGER_RATIO: 0.9;
export const COMPACT_INSTALL_RATIO: 0.4;
export const LAYER0_MAX_TOKENS: 300;
export const HOT_DB_SOFT_LIMIT_BYTES: number;
export const ARCHIVE_DIR_RELATIVE: '.local/archive';

export type MemoryStatus = 'candidate' | 'verified' | 'tombstone';
export type MemoryOrigin =
  | 'owner_explicit'
  | 'multi_source_corroborated'
  | 'observation'
  | 'model_summary'
  | 'assistant_output';

export const MEMORY_STATUSES: readonly MemoryStatus[];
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
  readonly triggerTokens: number;
  readonly installBudgetTokens: number;
  readonly usedTokens?: number;
  readonly needsCompaction?: boolean;
}

export interface SourceLineage {
  readonly source_id: string;
  readonly archive_vol: string;
  readonly span: Readonly<{ start: number; end: number }>;
  readonly revision: number;
}

export interface MemoryRecord {
  readonly id: string;
  readonly status: MemoryStatus;
  readonly origin: MemoryOrigin;
  readonly text: string;
  readonly lineage: SourceLineage;
}

export function computeCompactionBudget(input: CompactionBudgetInput): Readonly<CompactionBudget>;
export function validateSourceLineage(lineage: SourceLineage): Readonly<SourceLineage>;
export function validateMemoryRecord(record: MemoryRecord): Readonly<MemoryRecord>;
