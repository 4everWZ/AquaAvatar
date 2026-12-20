-- Canonical SQLite DDL for Aqua Companion 4-pillar long-context memory.
-- Single-entry local storage (no Neo4j / external graph DB required).
-- Compatible with future optional `rusqlite` + `zstd` backend feature.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Pillar 1: Bounded Layer 1 refined memories with bi-temporal validity,
-- 5 lifecycle tiers, and differential adaptive forgetting (FadeMem / REALM).
CREATE TABLE IF NOT EXISTS memories (
    id                          INTEGER PRIMARY KEY AUTOINCREMENT,
    scope                       TEXT    NOT NULL CHECK (scope IN ('owner', 'public')),
    character_id                TEXT    NOT NULL,
    subject                     TEXT    NOT NULL,
    claim                       TEXT    NOT NULL,
    space_item                  TEXT,
    status                      TEXT    NOT NULL CHECK (status IN ('candidate', 'verified')),
    tier                        TEXT    NOT NULL CHECK (tier IN ('pinned', 'trait', 'project', 'event', 'ephemeral')),
    revision                    INTEGER NOT NULL DEFAULT 1,
    source_ids_json             TEXT    NOT NULL DEFAULT '[]',
    non_model_source_ids_json   TEXT    NOT NULL DEFAULT '[]',
    evidence_kind               TEXT    NOT NULL,
    confidence                  REAL    NOT NULL DEFAULT 0.0,
    -- Bi-temporal 4 timestamps (Unix seconds, UTC):
    t_ingested                  INTEGER NOT NULL,
    valid_from                  INTEGER NOT NULL,
    valid_until                 INTEGER,
    invalidated_at              INTEGER,
    -- Adaptive forgetting & verified-only reconsolidation:
    strength                    REAL    NOT NULL DEFAULT 1.0,
    half_life_secs              INTEGER,
    demoted                     INTEGER NOT NULL DEFAULT 0,
    last_reconsolidated_episode TEXT,
    last_reconsolidated_at      INTEGER,
    episode_id                  TEXT,
    superseded_values_json      TEXT    NOT NULL DEFAULT '[]',
    ngram_tokens                TEXT    NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_memories_active
    ON memories (scope, character_id, demoted, invalidated_at, tier);
CREATE INDEX IF NOT EXISTS idx_memories_valid_until
    ON memories (valid_until)
    WHERE valid_until IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_memories_episode
    ON memories (episode_id)
    WHERE episode_id IS NOT NULL;

-- Episode segmentation (30 min inactivity gap, topic boundary, or unlinked channel switch).
CREATE TABLE IF NOT EXISTS episodes (
    episode_id       TEXT    PRIMARY KEY,
    channel          TEXT    NOT NULL,
    topic_key        TEXT    NOT NULL,
    active_task_id   TEXT,
    started_at       INTEGER NOT NULL,
    last_activity_at INTEGER NOT NULL,
    closed_at        INTEGER,
    archived         INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_episodes_open
    ON episodes (closed_at, archived, last_activity_at);
CREATE INDEX IF NOT EXISTS idx_episodes_task
    ON episodes (active_task_id)
    WHERE active_task_id IS NOT NULL;

-- Lightweight indexed entity edge table (replaces any external graph database).
CREATE TABLE IF NOT EXISTS entity_edges (
    edge_id        INTEGER PRIMARY KEY AUTOINCREMENT,
    src_entity     TEXT    NOT NULL,
    relation       TEXT    NOT NULL,
    dst_entity     TEXT    NOT NULL,
    source_id      TEXT    NOT NULL,
    episode_id     TEXT,
    t_ingested     INTEGER NOT NULL,
    valid_from     INTEGER NOT NULL,
    valid_until    INTEGER,
    invalidated_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_entity_edges_src
    ON entity_edges (src_entity, invalidated_at);
CREATE INDEX IF NOT EXISTS idx_entity_edges_dst
    ON entity_edges (dst_entity, invalidated_at);

-- Pillar 3: On-demand lexical + CJK 2/3-gram FTS5 index (external-content synced).
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
    subject,
    claim,
    space_item,
    ngram_tokens,
    content='memories',
    content_rowid='id',
    tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS trg_memories_fts_ai AFTER INSERT ON memories BEGIN
    INSERT INTO memories_fts(rowid, subject, claim, space_item, ngram_tokens)
    VALUES (new.id, new.subject, new.claim, coalesce(new.space_item, ''), new.ngram_tokens);
END;

CREATE TRIGGER IF NOT EXISTS trg_memories_fts_ad AFTER DELETE ON memories BEGIN
    INSERT INTO memories_fts(memories_fts, rowid, subject, claim, space_item, ngram_tokens)
    VALUES ('delete', old.id, old.subject, old.claim, coalesce(old.space_item, ''), old.ngram_tokens);
END;

CREATE TRIGGER IF NOT EXISTS trg_memories_fts_au AFTER UPDATE OF subject, claim, space_item, ngram_tokens ON memories BEGIN
    INSERT INTO memories_fts(memories_fts, rowid, subject, claim, space_item, ngram_tokens)
    VALUES ('delete', old.id, old.subject, old.claim, coalesce(old.space_item, ''), old.ngram_tokens);
    INSERT INTO memories_fts(rowid, subject, claim, space_item, ngram_tokens)
    VALUES (new.id, new.subject, new.claim, coalesce(new.space_item, ''), new.ngram_tokens);
END;

-- Suppression tombstones blocking re-extraction / resurrection after forget.
CREATE TABLE IF NOT EXISTS tombstones (
    claim_hash      TEXT    PRIMARY KEY,
    source_ids_json TEXT    NOT NULL DEFAULT '[]',
    forgotten_at    INTEGER NOT NULL
);

-- Pillar 4: Immutable monthly cold archive index (`.local/archive/YYYY-MM.jsonl.*`).
CREATE TABLE IF NOT EXISTS archive_index (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id   TEXT    NOT NULL,
    episode_id  TEXT,
    scope       TEXT    NOT NULL,
    archive_vol TEXT    NOT NULL,
    line_offset INTEGER NOT NULL,
    byte_offset INTEGER NOT NULL,
    byte_len    INTEGER NOT NULL,
    checksum    TEXT    NOT NULL,
    timestamp   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_archive_source
    ON archive_index (source_id);
CREATE INDEX IF NOT EXISTS idx_archive_episode
    ON archive_index (episode_id)
    WHERE episode_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_archive_ts
    ON archive_index (timestamp);

-- Checkpointed cursor for preemptible, idempotent Sleep-time consolidation.
CREATE TABLE IF NOT EXISTS sleep_cursor (
    job_name          TEXT    PRIMARY KEY,
    next_memory_idx   INTEGER NOT NULL DEFAULT 0,
    next_episode_idx  INTEGER NOT NULL DEFAULT 0,
    last_run_at       INTEGER NOT NULL DEFAULT 0,
    last_completed_at INTEGER
);
