import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ARCHIVE_DIR_RELATIVE,
  COMPACT_INSTALL_RATIO,
  COMPACT_TRIGGER_RATIO,
  CONTEXT_CONTRACT_VERSION,
  DEFAULT_MEMORY_LIMIT,
  DEMOTE_STRENGTH_THRESHOLD,
  EPISODE_INACTIVITY_GAP_MS,
  HOT_DB_SOFT_LIMIT_BYTES,
  LAYER0_MAX_TOKENS,
  LONG_HORIZON_MIN_CASES,
  MEMORY_TIERS,
  MICRO_PRUNE_TARGET_RATIO,
  MICRO_PRUNE_TRIGGER_RATIO,
  TIER_HALF_LIFE_DAYS,
  computeCompactionBudget,
  decayMemoryStrength,
  formatClearedPlaceholder,
  shouldSegmentEpisode,
  validateBiTemporalValidity,
  validateEntityEdge,
  validateMemoryRecord,
  validateSourceLineage,
} from './context.mjs';
import {
  IM_CONTRACT_VERSION,
  isOwnerAllowed,
  validateApprovalCard,
  validateImChannelPlugin,
  validateInboundMessage,
  validateOutboundMessage,
} from './im.mjs';
import {
  CANONICAL_TAIL_BONES,
  MOTION_CONTRACT_VERSION,
  WORLD_COORDINATES,
  validateCharacterRigContract,
  validateMotionIntent,
  validatePoseFrame,
} from './motion.mjs';
import { PLUGIN_HUB_VERSION } from '../engine/plugin_hub.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_EXTS = new Set(['.mjs', '.mts', '.js', '.ts', '.tsx', '.rs', '.py']);
const IGNORED_DIRS = new Set([
  'node_modules',
  'target',
  'dist',
  'build',
  'coverage',
  '.local',
  '.cargo-home',
  '__pycache__',
  '.venv',
]);
const MAX_SOURCE_LINES = 1000;
// Pre-existing files inherited from main (f23f3ee); AGENTS.md enforces <= 1,000 lines on all new L0-L4 files.
// Caps prevent these legacy files from growing further while refactoring is tracked separately.
const LEGACY_LINE_CEILINGS = Object.freeze({
  'packages/companion/src/chat.rs': 1391,
  'packages/companion/src/life.rs': 1193,
});

function collectSourceFiles(relDir) {
  const absRoot = path.join(REPO_ROOT, relDir);
  if (!fs.existsSync(absRoot)) return [];
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && SOURCE_EXTS.has(path.extname(entry.name))) {
        files.push(full);
      }
    }
  }
  walk(absRoot);
  return files;
}

function countLines(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  if (content.length === 0) return 0;
  return content.split(/\r?\n/).length - (content.endsWith('\n') ? 1 : 0);
}

test('guardrail: every new source file under packages/, plugins/, apps/ is <= 1,000 lines', () => {
  const violations = [];
  for (const dir of ['packages', 'plugins', 'apps']) {
    for (const file of collectSourceFiles(dir)) {
      const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
      const lines = countLines(file);
      const limit = LEGACY_LINE_CEILINGS[rel] ?? MAX_SOURCE_LINES;
      if (lines > limit) {
        violations.push(`${rel} (${lines} lines > limit ${limit})`);
      }
    }
  }
  assert.deepEqual(violations, [], `Files exceeding line limit:\n${violations.join('\n')}`);
});

test('guardrail: core orchestrators do not directly import concrete plugin adapters', () => {
  const forbiddenImportPatterns = [
    /(?:import|from|require)\s*\(?['"][^'"]*plugins\//i,
    /(?:import|from|require)\s*\(?['"][^'"]*(?:telegram|onebot|qq_onebot|wecom)[^'"]*['"]/i,
    /\b(?:use|mod)\s+(?:telegram|onebot|qq_onebot|wecom)\b/i,
  ];
  const violations = [];
  for (const dir of ['packages/engine', 'packages/companion/src']) {
    for (const file of collectSourceFiles(dir)) {
      if (file.endsWith('.test.mjs') || file.endsWith('_tests.rs')) continue;
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) return;
        for (const pattern of forbiddenImportPatterns) {
          if (pattern.test(trimmed)) {
            violations.push(`${path.relative(REPO_ROOT, file)}:${idx + 1}: ${trimmed}`);
          }
        }
      });
    }
  }
  assert.deepEqual(violations, [], `Forbidden concrete plugin imports:\n${violations.join('\n')}`);
});

test('contracts: motion v1 constants and validators', () => {
  assert.equal(MOTION_CONTRACT_VERSION, 1);
  assert.equal(PLUGIN_HUB_VERSION, 1);
  assert.deepEqual(WORLD_COORDINATES, { unit: 'meters', up: 'Y', forward: 'Z', anchor: 'bottom-center' });

  const intent = validateMotionIntent({ prompt: '偷摸凑过来歪头看', spatialTarget: [0.3, 0, 0.2] });
  assert.equal(Object.isFrozen(intent), true);
  assert.equal(intent.mode, 'continuous');
  assert.throws(() => validateMotionIntent({ prompt: '' }), TypeError);
  assert.throws(() => validateMotionIntent({ prompt: 'hi', urgency: 1.5 }), RangeError);
  const tail = { target: [0.1, 0.2, -0.3], lift: 1, extension: 0, curl: -1 };
  const directed = validateMotionIntent({ prompt: 'move', tail });
  assert.deepEqual(directed.tail, tail);
  assert.ok(Object.isFrozen(directed.tail) && Object.isFrozen(directed.tail.target));
  for (const invalid of [{ lift: -1 }, { curl: 2 }, { extension: NaN }, { target: [0, 0] }, { pointer: true }]) {
    assert.throws(() => validateMotionIntent({ prompt: 'idle', tail: invalid }));
  }

  const frame = validatePoseFrame({
    timestampMs: 16.6,
    dtMs: 16.6,
    phase: 0.5,
    rootPosition: [0, 0, 0],
    rootVelocity: [0, 0, 0],
    joints: { headYaw: 0.2 },
    tailAngles: [0, 0, 0, 0, 0, 0, 0],
    flukeRollL: 0.05,
    flukeRollR: -0.05,
    blendShapes: { Mouth_Gulp_Open: 0.4, eyeYaw: -0.3 },
    contacts: { Foot_L: 'planted', Foot_R: 'planted' },
  });
  assert.equal(Object.isFrozen(frame), true);
  const curved = validatePoseFrame({ ...frame, tailShapeBlend: .7, tailPitch: frame.tailAngles, tailRoll: frame.tailAngles });
  assert.equal(curved.tailShapeBlend, .7);
  assert.ok(Object.isFrozen(curved.tailRoll) && Object.isFrozen(curved.tailPitch));
  assert.throws(() => validatePoseFrame({ ...frame, tailShapeBlend: -1 }), RangeError);
  assert.throws(() => validatePoseFrame({ ...frame, tailAngles: [0, 0] }), TypeError);
  assert.throws(() => validatePoseFrame({ ...frame, blendShapes: { Mouth_Gulp_Open: 1.2 } }), RangeError);

  const rig = validateCharacterRigContract({
    rigId: 'aqua_chibi_v1',
    form: 'chibi',
    heightMeters: 0.85,
    bones: ['Hips', 'Head', ...CANONICAL_TAIL_BONES],
  });
  assert.equal(rig.allowDorsalFin, false);
  assert.throws(() => validateCharacterRigContract({
    rigId: 'bad',
    form: 'chibi',
    heightMeters: 0.85,
    bones: ['Hips', 'Head'],
  }), TypeError);
});

test('contracts: im v1 owner allowlist and message/card/plugin validators', () => {
  assert.equal(IM_CONTRACT_VERSION, 1);
  assert.equal(isOwnerAllowed(['owner_42'], 'owner_42'), true);
  assert.equal(isOwnerAllowed(['owner_42'], 'stranger_99'), false);
  assert.equal(isOwnerAllowed(['*'], 'owner_42'), false);
  assert.equal(isOwnerAllowed([], 'owner_42'), false);

  const inbound = validateInboundMessage({
    channel: 'telegram',
    messageId: 'msg-1',
    conversationId: 'conv-1',
    senderId: 'owner_42',
    text: '帮我收好这个文件',
    receivedAtMs: 1700000000000,
  });
  assert.equal(Object.isFrozen(inbound), true);
  assert.throws(() => validateInboundMessage({
    channel: 'telegram',
    messageId: 'msg-2',
    conversationId: 'conv-1',
    senderId: 'owner_42',
    text: '   ',
    receivedAtMs: 1700000000000,
  }), TypeError);

  const card = validateApprovalCard({
    cardId: 'card-1',
    actionType: 'stomach_organize',
    summary: 'Move 2 files inside workspace',
    expiresAtMs: 1700000060000,
    allowedDecisions: ['approve', 'deny', 'spit_undo'],
    batchId: 'batch-7',
  });
  const outbound = validateOutboundMessage({
    channel: 'qq_onebot_v11',
    conversationId: 'conv-1',
    text: '整理计划准备好了',
    approvalCard: card,
  });
  assert.equal(outbound.approvalCard.batchId, 'batch-7');

  const plugin = validateImChannelPlugin({
    id: 'tg_local',
    domain: 'im_channel',
    apiVersion: 1,
    channel: 'telegram',
    start() {},
    async send() { return { ok: true }; },
    stop() {},
  });
  assert.equal(Object.isFrozen(plugin), true);
});

test('contracts: context v1 constants, hard-budget compaction, lineage, and anti-self-promotion', () => {
  assert.equal(CONTEXT_CONTRACT_VERSION, 1);
  assert.equal(DEFAULT_MEMORY_LIMIT, 100);
  assert.equal(COMPACT_TRIGGER_RATIO, 0.9);
  assert.equal(COMPACT_INSTALL_RATIO, 0.4);
  assert.equal(LAYER0_MAX_TOKENS, 300);
  assert.equal(HOT_DB_SOFT_LIMIT_BYTES, 20 * 1024 * 1024);
  assert.equal(ARCHIVE_DIR_RELATIVE, '.local/archive');

  const budget = computeCompactionBudget({ windowTokens: 100000, baseTokens: 10000, reserveTokens: 5000, usedTokens: 90000 });
  assert.equal(budget.microPruneTriggerTokens, 70000);
  assert.equal(budget.microPruneTargetTokens, 55000);
  assert.equal(budget.triggerTokens, 90000);
  assert.equal(budget.installBudgetTokens, 34000);
  assert.equal(budget.needsMicroPrune, true);
  assert.equal(budget.needsCompaction, true);
  assert.equal(budget.deBloatStage, 'compact');

  const l1 = computeCompactionBudget({ windowTokens: 100000, baseTokens: 10000, reserveTokens: 5000, usedTokens: 70000 });
  assert.equal(l1.needsMicroPrune, true);
  assert.equal(l1.needsCompaction, false);
  assert.equal(l1.deBloatStage, 'micro_prune');

  const under = computeCompactionBudget({ windowTokens: 100000, baseTokens: 10000, reserveTokens: 5000, usedTokens: 69999 });
  assert.equal(under.needsMicroPrune, false);
  assert.equal(under.needsCompaction, false);
  assert.equal(under.deBloatStage, 'none');

  assert.equal(MICRO_PRUNE_TRIGGER_RATIO, 0.7);
  assert.equal(MICRO_PRUNE_TARGET_RATIO, 0.55);
  assert.equal(DEMOTE_STRENGTH_THRESHOLD, 0.15);
  assert.equal(EPISODE_INACTIVITY_GAP_MS, 30 * 60 * 1000);
  assert.equal(LONG_HORIZON_MIN_CASES, 50);
  assert.deepEqual(MEMORY_TIERS, ['pinned', 'trait', 'project', 'event', 'ephemeral']);
  assert.equal(TIER_HALF_LIFE_DAYS.pinned, null);
  assert.equal(TIER_HALF_LIFE_DAYS.trait, 180);
  assert.equal(TIER_HALF_LIFE_DAYS.project, 30);

  assert.equal(
    formatClearedPlaceholder({ kind: 'tool_output', refId: 'tool:12', bytes: 4096 }),
    '[cleared:tool_output ref_id=tool:12 bytes=4096]',
  );
  assert.throws(() => formatClearedPlaceholder({ kind: 'Bad-Kind', refId: 'tool:1', bytes: 10 }), TypeError);

  const bt = validateBiTemporalValidity({ t_ingested: 100, valid_from: 100, valid_until: 500, invalidated_at: null });
  assert.equal(Object.isFrozen(bt), true);
  assert.throws(() => validateBiTemporalValidity({ t_ingested: 100, valid_from: 200, valid_until: 100 }), RangeError);

  const edge = validateEntityEdge({
    edge_id: 'edge:1',
    src_entity: 'aqua',
    relation: 'reads',
    dst_entity: 'book:sea',
    source_id: 'chat:conv1:12',
    t_ingested: 100,
    valid_from: 100,
    valid_until: null,
    invalidated_at: null,
  });
  assert.equal(Object.isFrozen(edge), true);

  assert.equal(decayMemoryStrength({ tier: 'pinned', strength: 0.9, elapsedDays: 365 }), 0.9);
  assert.ok(Math.abs(decayMemoryStrength({ tier: 'project', strength: 1.0, elapsedDays: 30 }) - 0.5) < 1e-9);
  assert.ok(Math.abs(decayMemoryStrength({ tier: 'trait', strength: 1.0, elapsedDays: 180 }) - 0.5) < 1e-9);
  assert.equal(decayMemoryStrength({ tier: 'event', strength: 0.8, elapsedDays: 10 }), 0.8);
  assert.ok(decayMemoryStrength({ tier: 'ephemeral', strength: 1.0, elapsedDays: 3 }) < DEMOTE_STRENGTH_THRESHOLD);

  assert.equal(shouldSegmentEpisode({ gapMs: 5 * 60 * 1000, channelChanged: true, hasSharedActiveTask: true }), false);
  assert.equal(shouldSegmentEpisode({ gapMs: 5 * 60 * 1000, channelChanged: true, hasSharedActiveTask: false }), true);
  assert.equal(shouldSegmentEpisode({ gapMs: 30 * 60 * 1000, hasSharedActiveTask: true }), true);
  assert.equal(shouldSegmentEpisode({ topicChanged: true, hasSharedActiveTask: true }), true);

  const lineage = validateSourceLineage({
    source_id: 'chat:conv1:12',
    archive_vol: '2026-12.jsonl.zst',
    span: { start: 10, end: 48 },
    revision: 1,
  });
  assert.equal(Object.isFrozen(lineage), true);
  assert.throws(() => validateSourceLineage({ ...lineage, archive_vol: '../escape.jsonl' }), TypeError);
  assert.throws(() => validateSourceLineage({ ...lineage, span: { start: 50, end: 10 } }), RangeError);
  assert.throws(() => validateSourceLineage({ ...lineage, revision: 0 }), RangeError);

  const verified = validateMemoryRecord({
    id: 'mem_owner_pref_1',
    status: 'verified',
    origin: 'owner_explicit',
    text: 'Prefers concise Chinese replies.',
    tier: 'trait',
    strength: 0.95,
    episode_id: 'ep:20261220:1',
    t_ingested: 100,
    valid_from: 100,
    valid_until: null,
    invalidated_at: null,
    lineage,
  });
  assert.equal(Object.isFrozen(verified), true);
  assert.equal(verified.tier, 'trait');
  assert.equal(verified.strength, 0.95);
  assert.equal(verified.episode_id, 'ep:20261220:1');
  assert.throws(() => validateMemoryRecord({
    id: 'mem_bad_promo',
    status: 'verified',
    origin: 'model_summary',
    text: 'Self promoted claim',
    lineage,
  }), TypeError);
  assert.throws(() => validateMemoryRecord({
    id: 'mem_bad_promo_2',
    status: 'verified',
    origin: 'assistant_output',
    text: 'Assistant claim',
    lineage,
  }), TypeError);
});

test('released desktop entry can load its real activity domain and every declared ESM dependency from the packaged manifest', () => {
  const build=fs.readFileSync(path.join(REPO_ROOT,'apps/desktop-3d/src-tauri/build.rs'),'utf8');
  const shipped=new Set(Array.from(build.matchAll(/"([^"]+\.(?:mjs|json))"/g),m=>m[1]));
  const seen=new Set(),missing=[];
  function walk(entry){
    if(seen.has(entry))return;seen.add(entry);
    if(!shipped.has(entry))missing.push(entry);
    const source=fs.readFileSync(path.join(REPO_ROOT,entry),'utf8');
    if(entry.endsWith('.json')){JSON.parse(source);return;}
    for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"](\.{1,2}\/[^'"]+\.(?:mjs|json))['"]/g)){
      walk(path.posix.normalize(path.posix.join(path.posix.dirname(entry),m[1])));
    }
  }
  walk('apps/desktop-3d/src/desktop.mjs');
  for(const domain of ['packages/engine/activity_presentation.mjs','packages/contracts/activity_presentation.mjs','packages/engine/plugin_hub.mjs'])
    assert.ok(seen.has(domain),'ordinary desktop no longer reaches '+domain);
  assert.deepEqual(missing,[],'renderer module unreachable in the packaged WebView');
});
