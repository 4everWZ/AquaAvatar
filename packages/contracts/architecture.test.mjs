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
  HOT_DB_SOFT_LIMIT_BYTES,
  LAYER0_MAX_TOKENS,
  computeCompactionBudget,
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
const IGNORED_DIRS = new Set(['node_modules', 'target', 'dist', '.local', '__pycache__', '.venv']);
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
      if (IGNORED_DIRS.has(entry.name)) continue;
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

test('guardrail: core orchestrators do not directly import concrete IM/voice plugin adapters', () => {
  const forbiddenImportPatterns = [
    /(?:import|from|require)\s*\(?['"][^'"]*plugins\/(?:voice|im)\//i,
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
  assert.equal(budget.triggerTokens, 90000);
  assert.equal(budget.installBudgetTokens, 34000);
  assert.equal(budget.needsCompaction, true);

  const under = computeCompactionBudget({ windowTokens: 100000, baseTokens: 10000, reserveTokens: 5000, usedTokens: 89999 });
  assert.equal(under.needsCompaction, false);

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
    lineage,
  });
  assert.equal(Object.isFrozen(verified), true);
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
