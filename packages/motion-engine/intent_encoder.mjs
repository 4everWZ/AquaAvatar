// Zero-dependency bilingual (ZH + EN) natural-language motion intent encoder.
// Maps short Omni action prompts -> 36-D continuous intent vector + spatial offset.
// Strictly local (<0.5 ms per call, zero network/API dependencies).

export const INTENT_DIM = 36;

export const SKILL_NAMES = Object.freeze([
  'idle',
  'walk',
  'sneak_peek',
  'look_interrupt',
  'anticipate_feed',
  'gulp_swallow',
  'spit_undo',
  'read',
  'happy',
  'sleep',
]);

// Continuous descriptor slices inside z_intent (total = 36):
// [0..9]   skill prototype mixture weights (sum <= 1, L1-normalized when active)
// [10..15] kinematics: energy, speed, crouch, leanForward, curiosityTilt, tailActivity
// [16..21] expression: mouthOpen, cheekPuff, eyeCurious, eyeHappy, eyeClosed, valence
// [22..25] spatial cues: dirX, dirY, dirZ, proximity
// [26..35] hashed character/word n-gram smooth residual projection (for unseen phrases)

const KINEMATIC_OFFSET = 10;
const EXPRESSION_OFFSET = 16;
const SPATIAL_OFFSET = 22;
const NGRAM_OFFSET = 26;
const NGRAM_DIM = INTENT_DIM - NGRAM_OFFSET;

/** @type {Readonly<Record<string, { kinematics: number[], expression: number[], mood: string, zh: string[], en: string[] }>>} */
export const SKILL_PROTOTYPES = Object.freeze({
  idle: Object.freeze({
    kinematics: [0.15, 0.0, 0.0, 0.0, 0.05, 0.2],
    expression: [0.0, 0.0, 0.05, 0.1, 0.0, 0.2],
    mood: 'calm',
    zh: ['待机', '站着', '发呆', '安静站', '呼吸', '原地', '放松', '平常', '静静'],
    en: ['idle', 'stand', 'breathe', 'relax', 'calm', 'wait', 'still', 'quietly'],
  }),
  walk: Object.freeze({
    kinematics: [0.65, 0.85, 0.0, 0.18, 0.0, 0.55],
    expression: [0.0, 0.0, 0.1, 0.2, 0.0, 0.3],
    mood: 'active',
    zh: ['走', '散步', '迈步', '走过去', '走过来', '移动', '踱步', '溜达', '前行', '靠近', '退后', '跑步', '奔跑', '小跑', '快跑'],
    en: ['walk', 'stroll', 'step', 'move', 'pace', 'wander', 'stride', 'approach', 'go to', 'run', 'jog', 'sprint'],
  }),
  sneak_peek: Object.freeze({
    kinematics: [0.42, 0.35, 0.45, 0.65, 0.85, 0.38],
    expression: [0.08, 0.0, 0.95, 0.15, 0.0, 0.45],
    mood: 'curious',
    zh: ['偷看', '蹑手蹑脚', '偷摸', '凑过来', '探头', '歪头', '好奇', '悄悄', '潜行', '窥视', '写文档', '偷瞄', '凑到'],
    en: ['sneak', 'peek', 'tiptoe', 'creep', 'curious', 'tilt head', 'lean in', 'spy', 'peer', 'quietly approach'],
  }),
  look_interrupt: Object.freeze({
    kinematics: [0.58, 0.1, 0.05, 0.15, 0.35, 0.45],
    expression: [0.12, 0.0, 0.65, 0.1, 0.0, 0.1],
    mood: 'alert',
    zh: ['被叫住', '转头', '回头', '改向', '打断', '等等', '看我', '注意', '抬头看', '突然', '停下', '转向', '听到'],
    en: ['look', 'turn', 'interrupt', 'halt', 'stop', 'notice', 'hey', 'redirect', 'react', 'attention', 'whip around', 'reverse'],
  }),
  anticipate_feed: Object.freeze({
    kinematics: [0.72, 0.22, 0.22, 0.55, 0.2, 0.85],
    expression: [0.92, 0.05, 0.4, 0.55, 0.0, 0.8],
    mood: 'eager',
    zh: ['张嘴', '期待', '接住', '投喂', '拖文件', '喂', '想吃', '啊呜', '准备吃', '递过来', '张大嘴', '快给我', '文件'],
    en: ['open mouth', 'anticipate', 'feed', 'drag file', 'file', 'catch', 'hungry', 'eager', 'ahhh', 'drop', 'ready to eat', 'mouth open'],
  }),
  gulp_swallow: Object.freeze({
    kinematics: [0.52, 0.0, 0.15, 0.2, -0.1, 0.48],
    expression: [0.22, 0.92, 0.05, 0.45, 0.32, 0.65],
    mood: 'satisfied',
    zh: ['吞咽', '咀嚼', '吞', '咽', '嚼', '吃掉', '咽下去', '鼓腮', '咕嘟', '吃下', '消化', '塞满'],
    en: ['gulp', 'swallow', 'chew', 'munch', 'bite', 'eat', 'digest', 'puff', 'nom', 'chomp'],
  }),
  spit_undo: Object.freeze({
    kinematics: [0.85, 0.15, 0.35, 0.72, -0.25, 0.62],
    expression: [0.75, 0.35, 0.0, 0.0, 0.68, -0.55],
    mood: 'flustered',
    zh: ['咳嗽', '吐出来', '吐出', '咳', '撤销', '退回', '呸', '呛', '吐', '还回去', '呕', '拒绝'],
    en: ['cough', 'spit', 'undo', 'eject', 'revert', 'reject', 'choke', 'hack', 'bleh', 'barf', 'return', 'spit out'],
  }),
  read: Object.freeze({
    kinematics: [0.12, 0.0, 0.18, 0.38, 0.12, 0.14],
    expression: [0.0, 0.0, 0.38, 0.12, 0.08, 0.25],
    mood: 'focused',
    zh: ['捧书', '看书', '阅读', '低头', '找行', '翻页', '学习', '书', '安静看', '研读', '浏览'],
    en: ['read', 'book', 'page', 'study', 'focus', 'scan', 'flip', 'reading', 'hold book', 'look down'],
  }),
  happy: Object.freeze({
    kinematics: [0.9, 0.25, -0.08, 0.08, 0.32, 1.0],
    expression: [0.35, 0.15, 0.15, 1.0, 0.1, 1.0],
    mood: 'happy',
    zh: ['开心', '晃尾', '摇尾巴', '摇尾', '高兴', '兴奋', '笑', '喜悦', '欢快', '夸', '好耶', '蹦', '可爱', '撒娇'],
    en: ['happy', 'joy', 'wag', 'excited', 'cheer', 'smile', 'glad', 'yay', 'delighted', 'bounce', 'giggle', 'love'],
  }),
  sleep: Object.freeze({
    kinematics: [0.04, 0.0, 0.68, 0.28, 0.42, 0.05],
    expression: [0.14, 0.05, 0.0, 0.18, 0.95, 0.35],
    mood: 'sleepy',
    zh: ['犯困', '蜷缩', '睡觉', '打盹', '困了', '闭眼', '休息', '睡着', '晚安', '哈欠', '迷糊', '安睡', '窝着'],
    en: ['sleep', 'drowsy', 'curl', 'nap', 'tired', 'yawn', 'snooze', 'slumber', 'doze', 'bedtime', 'sleepy', 'eyes closed'],
  }),
});

// Authorized desktop moods use the same continuous descriptors as the body
// policy. They influence affect without introducing action/scene weights.
// Kinematic order mirrors the prototypes above; only energy, tilt and tail
// activity are applied as affect modifiers, leaving task speed unchanged.
const AUTONOMY_AFFECTS = Object.freeze({
  calm: SKILL_PROTOTYPES.idle,
  curious: SKILL_PROTOTYPES.sneak_peek,
  cheerful: Object.freeze({
    kinematics: [0.68, 0.30, 0.0, 0.20, 0.18, 0.72],
    expression: [0.22, 0.08, 0.15, 0.86, 0.06, 0.85],
  }),
  focused: SKILL_PROTOTYPES.read,
  playful: Object.freeze({
    kinematics: [0.94, 0.45, -0.07, 0.28, 0.55, 0.98],
    expression: [0.25, 0.13, 0.65, 0.88, 0.02, 0.90],
  }),
  sleepy: SKILL_PROTOTYPES.sleep,
  pouty: Object.freeze({
    kinematics: [0.36, 0.12, 0.22, 0.04, -0.30, 0.22],
    expression: [0.14, 0.52, 0.10, 0.03, 0.22, -0.72],
  }),
  surprised: Object.freeze({
    kinematics: [0.86, 0.08, 0.03, -0.05, 0.38, 0.52],
    expression: [0.74, 0.0, 0.96, 0.04, 0.0, 0.32],
  }),
});
export const AUTONOMY_MOODS = Object.freeze(Object.keys(AUTONOMY_AFFECTS));

const DIRECTION_RULES = Object.freeze([
  { re: /(最右边|右方|右侧|右边|往右|向右|靠右|far right|to the right|\bright\b)/i, axis: 0, sign: 1, mag: 0.7 },
  { re: /(最左边|左方|左侧|左边|往左|向左|靠左|far left|to the left|\bleft\b)/i, axis: 0, sign: -1, mag: 0.7 },
  { re: /(前面|前方|往前|向前|凑过来|凑近|靠近|过来|forward|closer|near|ahead|\bfront\b)/i, axis: 2, sign: 1, mag: 0.55 },
  { re: /(后面|后方|往后|向后|退后|后退|远离|退回|backward|back off|retreat|behind|\bback\b)/i, axis: 2, sign: -1, mag: 0.5 },
  { re: /(抬头|往上|向上|高处|上方|look up|\bup\b|above)/i, axis: 1, sign: 1, mag: 0.45 },
  { re: /(低头|往下|向下|地面|下方|look down|\bdown\b|below)/i, axis: 1, sign: -1, mag: 0.45 },
]);

const INTENSITY_BOOST_RE = /(猛地|迅速|快速|赶紧|非常|特别|大力|疯狂|狠狠|剧烈|用力|quick(?:ly)?|fast|rapid(?:ly)?|very|big|huge|strong(?:ly)?|sharp(?:ly)?|sudden(?:ly)?)/i;
const INTENSITY_CALM_RE = /(轻轻|慢慢|悄悄|安静|轻微|稍微|轻柔|缓缓|gently|slowly|softly|quietly|slightly|lightly|calmly)/i;

// Life issues a semantic activity request independently of motion direction.
// Keep the trained 36-D descriptor and its original skill taxonomy intact.
const ACTIVITY_PROMPTS = new Map([
  ['sit', 'sit'], ['sit down', 'sit'], ['坐下', 'sit'], ['坐着', 'sit'],
  ['nap', 'nap'], ['sleep', 'nap'], ['小憩', 'nap'], ['打盹', 'nap'], ['休息', 'nap'],
  ['read', 'read'], ['看书', 'read'], ['阅读', 'read'],
  ['eat', 'eat'], ['吃点心', 'eat'], ['吃东西', 'eat'],
]);

// Fast FNV-1a 32-bit hash for deterministic zero-dep n-gram projection.
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Compute soft n-gram residual features so unseen phrases map smoothly & distinctly.
function accumulateNgrams(text, out) {
  const clean = text.toLowerCase().replace(/[\s，。！？、,.;:!?'"()（）【】[\]]+/g, ' ').trim();
  if (!clean) return;
  const len = clean.length;
  let count = 0;
  for (let n = 1; n <= 3; n++) {
    if (len < n) continue;
    const weight = n === 1 ? 0.25 : n === 2 ? 0.65 : 0.9;
    for (let i = 0; i <= len - n; i++) {
      const gram = clean.slice(i, i + n);
      if (gram.trim().length === 0) continue;
      const h1 = fnv1a(gram);
      const h2 = fnv1a('#' + gram);
      const idx = h1 % NGRAM_DIM;
      const sign = (h2 & 1) === 0 ? 1 : -1;
      out[NGRAM_OFFSET + idx] += sign * weight;
      // Secondary spread hash reduces collisions for unseen words.
      const idx2 = (h2 >>> 4) % NGRAM_DIM;
      const sign2 = (h1 & 2) === 0 ? 0.5 : -0.5;
      out[NGRAM_OFFSET + idx2] += sign2 * weight;
      count++;
    }
  }
  if (count > 0) {
    let normSq = 0;
    for (let i = NGRAM_OFFSET; i < INTENT_DIM; i++) normSq += out[i] * out[i];
    if (normSq > 1e-8) {
      const inv = 0.6 / Math.sqrt(normSq);
      for (let i = NGRAM_OFFSET; i < INTENT_DIM; i++) out[i] *= inv;
    }
  }
}

function parseSpatialOffset(text, explicitTarget) {
  let dx = 0;
  let dy = 0;
  let dz = 0;
  let proximity = 0;

  if (text) {
    for (const rule of DIRECTION_RULES) {
      if (rule.re.test(text)) {
        if (rule.axis === 0) dx += rule.sign * rule.mag;
        else if (rule.axis === 1) dy += rule.sign * rule.mag;
        else dz += rule.sign * rule.mag;
      }
    }
    // Parse optional inline coordinates like x:0.6 or z=-0.4.
    const coordRe = /\b([xyz])\s*[:=]\s*(-?\d+(?:\.\d+)?)/gi;
    let m;
    while ((m = coordRe.exec(text)) !== null) {
      const val = clamp(parseFloat(m[2]), -2.5, 2.5);
      const axis = m[1].toLowerCase();
      if (axis === 'x') dx = val;
      else if (axis === 'y') dy = val;
      else if (axis === 'z') dz = val;
    }
    if (/(凑|近|贴|near|close|approach)/i.test(text)) proximity = 0.85;
    else if (/(远|退|far|away|retreat)/i.test(text)) proximity = -0.6;
  }

  if (explicitTarget && typeof explicitTarget === 'object') {
    if (Array.isArray(explicitTarget)) {
      if (Number.isFinite(explicitTarget[0])) dx = explicitTarget[0];
      if (Number.isFinite(explicitTarget[1])) dy = explicitTarget[1];
      if (Number.isFinite(explicitTarget[2])) dz = explicitTarget[2];
    } else {
      if (Number.isFinite(explicitTarget.x)) dx = explicitTarget.x;
      if (Number.isFinite(explicitTarget.y)) dy = explicitTarget.y;
      if (Number.isFinite(explicitTarget.z)) dz = explicitTarget.z;
    }
  }

  return [clamp(dx, -2.5, 2.5), clamp(dy, -1.5, 1.5), clamp(dz, -2.5, 2.5), clamp(proximity, -1, 1)];
}

const CJK_RE = /[\u4e00-\u9fff]/;

// Compute phrase match score: exact substring for CJK/multi-word phrases,
// stem/word matching for ASCII keywords (avoids noisy 2-char English bigram collisions),
// and bigram overlap for unseen CJK phrasings.
function fuzzyPhraseScore(lower, phrase) {
  if (CJK_RE.test(phrase)) {
    if (lower.includes(phrase)) {
      return 1.3 + Math.min(phrase.length, 6) * 0.25;
    }
    if (phrase.length < 2) return 0;
    let hits = 0;
    let total = 0;
    for (let i = 0; i < phrase.length - 1; i++) {
      const bg = phrase.slice(i, i + 2);
      if (bg.trim().length < 2) continue;
      total++;
      if (lower.includes(bg)) hits++;
    }
    if (total === 0 || hits === 0) return 0;
    return (hits / total) * 0.45;
  }

  // Multi-word English phrase (e.g. "open mouth", "spit out", "drag file")
  if (phrase.includes(' ')) {
    return lower.includes(phrase) ? 1.8 : 0;
  }

  // Single ASCII keyword: match full word or morphological inflection (e.g. wag -> wagging, sleep -> sleepy)
  const reIdx = lower.indexOf(phrase);
  if (reIdx >= 0) {
    const beforeOk = reIdx === 0 || !/[a-z0-9]/.test(lower[reIdx - 1]);
    const afterIdx = reIdx + phrase.length;
    const afterOk = afterIdx >= lower.length || !/[a-z0-9]/.test(lower[afterIdx]);
    if (beforeOk && afterOk) return 1.65;
    if (beforeOk && phrase.length >= 3) return 1.25; // prefix match (wagging, coughing, sleepy, etc.)
  }
  return 0;
}

/**
 * Return the canonical 36-D intent vector for a named skill.
 * @param {string} skillName
 * @returns {Float32Array}
 */
export function getSkillPrototypeVector(skillName) {
  const vec = new Float32Array(INTENT_DIM);
  const idx = SKILL_NAMES.indexOf(skillName);
  const safeIdx = idx >= 0 ? idx : 0;
  const proto = SKILL_PROTOTYPES[SKILL_NAMES[safeIdx]];
  vec[safeIdx] = 1.0;
  for (let i = 0; i < 6; i++) vec[KINEMATIC_OFFSET + i] = proto.kinematics[i];
  for (let i = 0; i < 6; i++) vec[EXPRESSION_OFFSET + i] = proto.expression[i];
  return vec;
}

/**
 * Smoothly blend two 36-D intent vectors.
 * @param {Float32Array|ArrayLike<number>} a
 * @param {Float32Array|ArrayLike<number>} b
 * @param {number} alpha 0 -> a, 1 -> b
 * @param {Float32Array} [out]
 * @returns {Float32Array}
 */
export function blendIntents(a, b, alpha, out = new Float32Array(INTENT_DIM)) {
  const t = clamp(alpha, 0, 1);
  const s = 1 - t;
  for (let i = 0; i < INTENT_DIM; i++) {
    out[i] = a[i] * s + b[i] * t;
  }
  return out;
}

/**
 * Encode a bilingual (ZH + EN) natural-language motion prompt into a continuous 36-D intent vector.
 * Zero external dependencies, zero network calls, typically <0.05 ms per call.
 *
 * @param {string|{ prompt?: string, skillHint?: string, target?: number[]|{x?:number,y?:number,z?:number} }} input
 * @param {{ target?: number[]|{x?:number,y?:number,z?:number}, skillHint?: string }} [options]
 */
export function encodeIntent(input, options = {}) {
  const isObj = input && typeof input === 'object';
  const prompt = typeof input === 'string' ? input : (isObj && typeof input.prompt === 'string' ? input.prompt : '');
  const skillHint = (isObj ? input.skillHint : undefined) ?? options.skillHint;
  const explicitTarget = (isObj ? input.target : undefined) ?? options.target;
  const explicitMood = (isObj ? input.mood : undefined) ?? options.mood;
  const suppliedUrgency = (isObj ? input.urgency : undefined) ?? options.urgency;
  const urgency = Number.isFinite(suppliedUrgency) ? clamp(suppliedUrgency, 0, 1) : 0.5;

  const lower = prompt.toLowerCase().trim();
  const activity = ACTIVITY_PROMPTS.get(lower) ?? null;
  const scores = new Float32Array(SKILL_NAMES.length);
  let totalScore = 0;

  for (let s = 0; s < SKILL_NAMES.length; s++) {
    const name = SKILL_NAMES[s];
    const proto = SKILL_PROTOTYPES[name];
    let score = 0;

    if (skillHint && skillHint === name) {
      score += 2.5;
    }
    if (lower) {
      if (lower === name) score += 2.5;
      for (const kw of proto.zh) {
        score += fuzzyPhraseScore(lower, kw);
      }
      for (const kw of proto.en) {
        score += fuzzyPhraseScore(lower, kw);
      }
    }
    scores[s] = score;
    totalScore += score;
  }

  // Sublinear saturation prevents repeated synonyms in one skill from drowning out co-skills
  // while keeping pure single-skill prompts cleanly dominant.
  const satScores = new Float32Array(SKILL_NAMES.length);
  let satSum = 0;
  for (let s = 0; s < SKILL_NAMES.length; s++) {
    const raw = scores[s];
    const sat = raw > 0.05 ? Math.log1p(raw * 1.15) : raw * 0.2;
    satScores[s] = sat;
    satSum += sat;
  }

  // Fallback smoothly to idle when no keywords match, still preserving n-gram uniqueness.
  let confidence = 0;
  if (totalScore <= 1e-4 || satSum <= 1e-6) {
    satScores[0] = 1.0;
    satSum = 1.0;
    confidence = lower.length > 0 ? 0.15 : 1.0;
  } else {
    confidence = clamp(totalScore / 3.0, 0.2, 1.0);
  }

  const weights = new Float32Array(SKILL_NAMES.length);
  let wSum = 0;
  for (let s = 0; s < SKILL_NAMES.length; s++) {
    const w = satScores[s] > 0 ? Math.pow(satScores[s] / satSum, 1.1) : 0;
    weights[s] = w;
    wSum += w;
  }
  if (wSum <= 1e-8) {
    weights[0] = 1.0;
    wSum = 1.0;
  }

  const vector = new Float32Array(INTENT_DIM);
  const skillWeights = {};
  let dominantIdx = 0;
  let dominantWeight = -1;

  for (let s = 0; s < SKILL_NAMES.length; s++) {
    const w = weights[s] / wSum;
    weights[s] = w;
    vector[s] = w;
    skillWeights[SKILL_NAMES[s]] = w;
    if (w > dominantWeight) {
      dominantWeight = w;
      dominantIdx = s;
    }
    const proto = SKILL_PROTOTYPES[SKILL_NAMES[s]];
    for (let i = 0; i < 6; i++) vector[KINEMATIC_OFFSET + i] += proto.kinematics[i] * w;
    for (let i = 0; i < 6; i++) vector[EXPRESSION_OFFSET + i] += proto.expression[i] * w;
  }

  // Intensity modifiers smoothly modulate energy, speed, and tail activity.
  if (lower) {
    if (INTENSITY_BOOST_RE.test(lower)) {
      vector[KINEMATIC_OFFSET + 0] = clamp(vector[KINEMATIC_OFFSET + 0] * 1.25 + 0.12, 0, 1);
      vector[KINEMATIC_OFFSET + 1] = clamp(vector[KINEMATIC_OFFSET + 1] * 1.3 + 0.1, 0, 1);
      vector[KINEMATIC_OFFSET + 5] = clamp(vector[KINEMATIC_OFFSET + 5] * 1.2 + 0.1, 0, 1);
    } else if (INTENSITY_CALM_RE.test(lower)) {
      vector[KINEMATIC_OFFSET + 0] = clamp(vector[KINEMATIC_OFFSET + 0] * 0.7, 0, 1);
      vector[KINEMATIC_OFFSET + 1] = clamp(vector[KINEMATIC_OFFSET + 1] * 0.65, 0, 1);
      vector[KINEMATIC_OFFSET + 5] = clamp(vector[KINEMATIC_OFFSET + 5] * 0.75, 0, 1);
    }
  }

  // Preserve skill weights; adapt existing affect descriptors for known moods.
  const affect = Object.prototype.hasOwnProperty.call(AUTONOMY_AFFECTS, explicitMood)
    ? AUTONOMY_AFFECTS[explicitMood]
    : Object.values(SKILL_PROTOTYPES).find(proto => proto.mood === explicitMood);
  if (affect) {
    for (let i = 0; i < 6; i++) {
      vector[EXPRESSION_OFFSET + i] = vector[EXPRESSION_OFFSET + i] * 0.6 + affect.expression[i] * 0.4;
    }
    for (const i of [0, 4, 5]) {
      vector[KINEMATIC_OFFSET + i] = vector[KINEMATIC_OFFSET + i] * 0.6 + affect.kinematics[i] * 0.4;
    }
  }
  const intensity = 0.65 + urgency * 0.7;
  for (const i of [0, 1, 5]) {
    vector[KINEMATIC_OFFSET + i] = clamp(vector[KINEMATIC_OFFSET + i] * intensity, 0, 1);
  }

  const [dx, dy, dz, proximity] = parseSpatialOffset(lower, explicitTarget);
  vector[SPATIAL_OFFSET + 0] = clamp(dx, -1, 1);
  vector[SPATIAL_OFFSET + 1] = clamp(dy, -1, 1);
  vector[SPATIAL_OFFSET + 2] = clamp(dz, -1, 1);
  vector[SPATIAL_OFFSET + 3] = proximity;

  accumulateNgrams(lower, vector);

  const dominantSkill = SKILL_NAMES[dominantIdx];
  const mood = explicitMood ?? SKILL_PROTOTYPES[dominantSkill].mood;

  return {
    vector,
    skillWeights,
    dominantSkill,
    mood,
    activity,
    urgency,
    spatialOffset: [dx, dy, dz],
    confidence,
  };
}
