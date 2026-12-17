import { fetchJsonOptional, loadImageFromSource } from '../../packages/engine/assets.mjs';
import { clamp, makeGridMesh, mix, smoothstep } from '../../packages/engine/mesh.mjs';
import { PluginRegistry, PluginSession } from '../../packages/engine/plugins.mjs';
import { AvatarRenderer } from '../../packages/engine/renderer.mjs';

const hair = /^(?:back|front)_hair(?:_[a-z0-9]+)?$/;
const patches = new Set(['eyes_up', 'eyes_half', 'eyes_closed', 'mouth_small', 'mouth_open']);
const animated = id => id === 'tail' || hair.test(id);
const pixelExtent = n => Number.isInteger(n) && n > 0 && n <= 2048;

// The portrait may be a native-resolution crop of a larger, already lit scene.
// Expose only the registration used for playback, never local production notes.
export function readingRegistration({ width, height, scene }) {
  if (scene === undefined) return undefined;
  const { width: w, height: h, origin } = scene ?? {};
  if (![w, h].every(n => Number.isInteger(n) && n > 0 && n <= 4096)
    || !Array.isArray(origin) || origin.length !== 2 || !origin.every(n => Number.isInteger(n) && n >= 0)
    || origin[0] + width > w || origin[1] + height > h) {
    throw new RangeError('Invalid reading scene registration.');
  }
  return { width: w, height: h, origin: [...origin] };
}

/** The desktop stager and browser read the same format. Paths are flat, local PNG basenames. */
export function validateReadingManifest(raw) {
  if (raw?.format !== 'aqua-reading-portrait' || raw.apiVersion !== 1) {
    throw new TypeError('Unsupported reading portrait manifest.');
  }
  const { width, height, anchor, layers } = raw;
  const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isInteger)
    && p[0] >= 0 && p[0] < width && p[1] >= 0 && p[1] < height;
  if (!pixelExtent(width) || !pixelExtent(height) || !point(anchor)) {
    throw new RangeError('Invalid reading portrait dimensions or seat anchor.');
  }
  readingRegistration(raw);
  if (raw.nook !== undefined && raw.nook !== 'nook.png') {
    throw new TypeError('Invalid reading nook filename.');
  }
  if (!Array.isArray(layers) || layers.length < 1 || layers.length > 24) {
    throw new RangeError('Invalid reading layer count.');
  }
  const ids = new Set();
  const files = new Set();
  for (const layer of layers) {
    const { id, rect, file, path } = layer ?? {};
    if (typeof id !== 'string' || id.length > 96 || ids.has(id) || !(id === 'body' || animated(id) || patches.has(id))) {
      throw new TypeError('Invalid or duplicate reading layer id.');
    }
    if (typeof file !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,95}\.png$/i.test(file)
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(file) || files.has(file.toLowerCase())) {
      throw new TypeError('Invalid or duplicate reading PNG filename.');
    }
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isInteger)
      || rect[0] < 0 || rect[1] < 0 || rect[2] < 1 || rect[3] < 1
      || rect[0] + rect[2] > width || rect[1] + rect[3] > height) {
      throw new RangeError(`Invalid reading layer bounds for ${id}.`);
    }
    if (animated(id)) {
      if (!Array.isArray(path) || path.length < 2 || path.length > 8 || !path.every(point)
        || new Set(path.map(p => p.join(','))).size !== path.length) {
        throw new RangeError(`Invalid reading motion path for ${id}.`);
      }
    } else if (Object.hasOwn(layer, 'path')) {
      throw new TypeError('The body, book and expression patches must stay registered.');
    }
    if (Object.hasOwn(layer, 'ground') && (id !== 'tail' || !point(layer.ground)
      || path.length < 3 || path.at(-2)[1] <= path[0][1] || path.at(-1)[1] <= path.at(-2)[1]
      || layer.ground[1] <= path.at(-1)[1])) {
      throw new RangeError('A grounded tail needs a descending shaft, fork and ground contact.');
    }
    if (patches.has(id)) {
      if (!ids.has('body')) throw new TypeError('Expression patches must follow the body.');
      if (rect[2] * rect[3] > width * height / 5) throw new RangeError('Oversized expression patch.');
    }
    ids.add(id);
    files.add(file.toLowerCase());
  }
  if (!ids.has('body')) throw new TypeError('Missing reading body.');
  return raw;
}

// Eyelid positions are discrete drawings. Never blend two sets of lashes.
function blinkAt(seconds) {
  const time = seconds % 23;
  for (const start of [2.24, 6.66, 6.99, 11.86, 15.36, 20.7]) {
    const age = time - start;
    if (age >= 0 && age < 0.215) {
      return smoothstep(0, 0.071, age) * (1 - smoothstep(0.112, 0.215, age));
    }
  }
  return 0;
}

function speechAt(time) {
  // A short phrase has a quiet gap. A supplied speech envelope, including zero, overrides it.
  const pause = time % 2.64;
  const phase = 3.8 * time + 0.18 * Math.sin(5 * time);
  const strength = 0.7 + 0.3 * Math.cos(8.4 * time);
  return Math.abs(Math.cos(Math.PI * phase)) * strength * (1 - smoothstep(2.22, 2.46, pause));
}

export function portraitExpression(layers, time, pose, viseme) {
  const pick = (...names) => names.find(name => layers.has(name)) ?? null;
  const blink = Number.isFinite(pose.blink) ? pose.blink : (pose.still ? 0 : blinkAt(time));
  const speaking = pose.speaking || pose.activity === 'speaking';
  const listening = pose.thinking || ['listening', 'thinking'].includes(pose.activity);
  const lookingUp = speaking || listening || pose.gazeY < -0.25 || Math.abs(pose.gazeX) > 0.65;
  const eyes = blink >= 0.6 ? pick('eyes_closed', 'eyes_half')
    : blink >= 0.28 && layers.has('eyes_half') ? 'eyes_half'
      : lookingUp ? pick('eyes_up') : null;
  const level = viseme ? (['A', 'O', 'surprised'].includes(viseme) ? 1 : ['I', 'E', 'U'].includes(viseme) ? 0.35 : 0)
    : Number.isFinite(pose.speech) ? pose.speech : speaking ? speechAt(time) : 0;
  const mouth = level > 0.53 ? pick('mouth_open', 'mouth_small')
    : level >= 0.12 ? pick('mouth_small', 'mouth_open') : null;
  return { eyes, mouth };
}

// The peduncle drives both lobes together. Every vertex on a horizontal
// section moves by the same amount. There is no vertical motion, torsion or
// relative rotation between lobes. Leave a full strip fixed at both contacts.
export function bindGroundedTail(mesh, path, ground) {
  const root = path[0][1], neck = path.at(-2)[1], fork = path.at(-1)[1];
  const reach = neck - root;
  const floor = mix(fork, ground[1], 0.5);
  const rest = mesh.positions.slice();
  const rows = [];
  for (let k = 0; k < rest.length;) {
    const start = k;
    const y = rest[k + 1];
    while (k < rest.length && rest[k + 1] === y) k += 2;
    const u = clamp((y - root) / reach);
    rows.push({
      start, end: k,
      wave: smoothstep(0.2, 0.68, u) * (1 - smoothstep(0.7, 1, u)),
      phase: u * 2.1,
      lobe: smoothstep(0.7, 1, u) * (1 - smoothstep(neck, floor, y)),
    });
  }
  return time => {
    const follow = Math.sin(time * 1.4 - 2.16) * 0.0075;
    for (const { start, end, wave, phase, lobe } of rows) {
      const bend = Math.sin(time * 1.4 - phase) * 0.016 + Math.sin(time * 2.41 - 2 * phase) * 0.004;
      const shift = reach * (wave * bend + lobe * follow);
      for (let k = start; k < end; k += 2) mesh.positions[k] = rest[k] + shift;
    }
    // The flat fallback cannot express a fixed floor and a fixed root by rotation.
    return 0;
  };
}

// A centre line is measured once in the signed-off pose. Bind a continuous
// arc-length coordinate to every mesh vertex, even on a curved tail.
function bindChain(layer, mesh) {
  const { path, id } = layer;
  const [rootX, rootY] = path[0];
  const segments = [];
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    const [x, y] = path[i - 1];
    const dx = path[i][0] - x, dy = path[i][1] - y;
    const size = Math.hypot(dx, dy);
    segments.push({ x, y, dx, dy, size, at: length });
    length += size;
  }
  const tail = id === 'tail';
  // Both sets of long locks can share a cutout with the upper hair cap.
  // Keep the full row across the brows and crown fixed, even far from the
  // centre line. Independent, upward-pointing tufts use their own root.
  const hanging = !tail && path.at(-1)[1] - rootY > 0.8 * length;
  const includesCap = hanging && rootY - layer.rect[1] > 0.25 * length;
  const phase = tail ? 0 : (id.startsWith('front') ? 0.44 : 0) + (rootX + rootY) * 0.006;
  const knots = [];
  for (const segment of segments) {
    const n = Math.ceil(20 * segment.size / length);
    for (let i = 0; i < n; i++) {
      knots.push({
        x: segment.x + segment.dx * i / n, y: segment.y + segment.dy * i / n,
        s: (segment.at + segment.size * i / n) / length,
      });
    }
  }
  knots.push({ x: path.at(-1)[0], y: path.at(-1)[1], s: 1 });
  const rest = mesh.positions.slice();
  const bindings = [];
  const radius = Math.max(1, length / 10);
  for (let k = 0; k < rest.length; k += 2) {
    const x = rest[k], y = rest[k + 1];
    let sum = 0, weighted = 0;
    // Smooth nearest-segment projection avoids a sharp crease at the joint.
    for (const segment of segments) {
      const rx = x - segment.x, ry = y - segment.y;
      const u = clamp((rx * segment.dx + ry * segment.dy) / (segment.size * segment.size));
      const distance = Math.hypot(rx - u * segment.dx, ry - u * segment.dy);
      const w = 1 / (radius * radius + distance * distance) ** 2;
      weighted += w * (segment.at + u * segment.size);
      sum += w;
    }
    const s = clamp(weighted / (sum * length));
    const right = knots.findIndex((p, i) => i && p.s >= s);
    const a = knots[right - 1], b = knots[right];
    const blend = (s - a.s) / (b.s - a.s);
    const distance = hanging ? y - rootY : Math.hypot(x - rootX, y - rootY);
    const pin = smoothstep(0.11, 0.32, distance / length);
    bindings.push({ a, b, blend, pin, x: x - mix(a.x, b.x, blend), y: y - mix(a.y, b.y, blend) });
  }
  return time => {
    let dx = 0, dy = 0;
    for (let i = 0; i < knots.length; i++) {
      const knot = knots[i], s = knot.s;
      const wave = tail
        ? 0.084 * Math.sin(1.4 * time - 2.45 * s) + 0.029 * Math.sin(2.6 * time - 4.8 * s)
        : 0.027 * Math.sin(1.65 * time - 1.72 * s + phase) + 0.009 * Math.sin(3.08 * time - 2.2 * s);
      const angle = smoothstep(0.12, 0.81, s) * wave;
      knot.cos = Math.cos(angle) - 1;
      knot.sin = Math.sin(angle);
      if (i) {
        // Rotate each link about the already displaced parent. Its rest length is preserved.
        const parent = knots[i - 1];
        const vx = knot.x - parent.x, vy = knot.y - parent.y;
        dx += vx * knot.cos - vy * knot.sin;
        dy += vx * knot.sin + vy * knot.cos;
      }
      knot.dx = dx;
      knot.dy = dy;
    }
    for (let i = 0; i < bindings.length; i++) {
      const { a, b, blend, pin, x, y } = bindings[i];
      const c = mix(a.cos, b.cos, blend), s = mix(a.sin, b.sin, blend);
      mesh.positions[2 * i] = rest[2 * i] + pin * (mix(a.dx, b.dx, blend) + x * c - y * s);
      mesh.positions[2 * i + 1] = rest[2 * i + 1] + pin * (mix(a.dy, b.dy, blend) + x * s + y * c);
    }
    return includesCap ? 0 : knots[Math.floor(knots.length * 0.56)].sin * 0.52;
  };
}

function bindLayer(layer, order, source) {
  const { id, rect: [x, y, width, height] } = layer;
  if (!source || (source.naturalWidth ?? source.width) !== width || (source.naturalHeight ?? source.height) !== height) {
    throw new RangeError(`Reading layer does not match its declared dimensions: ${id}.`);
  }
  const divisions = pixels => animated(id) ? Math.max(8, Math.min(52, Math.ceil(pixels / 19))) : 1;
  const mesh = makeGridMesh({
    x: 0, y: 0, width, height, columns: divisions(width), rows: divisions(height),
    imageWidth: width, imageHeight: height,
  }, (u, v) => [x + u, y + v]);
  const drive = layer.ground ? bindGroundedTail(mesh, layer.path, layer.ground)
    : animated(id) ? bindChain(layer, mesh) : null;
  const rest = drive && mesh.positions.slice();
  const command = { order, source, sourceKey: id, topologyId: id, mesh, layer, angle: 0 };
  return { id, command, update(time, still) {
    if (!drive) return;
    if (still) mesh.positions.set(rest);
    command.angle = still ? 0 : drive(time);
  } };
}

export const readingPortraitPlugin = {
  id: 'reading-portrait',
  domain: 'rig',
  apiVersion: 1,
  create({ readingManifest, images }) {
    const { layers } = validateReadingManifest(readingManifest);
    const bound = layers.map((layer, i) => bindLayer(layer, i,
      images instanceof Map ? images.get(layer.id) : images[layer.id]));
    const ids = new Set(bound.map(l => l.id));
    return {
      contributeFrame(frame) {
        return { reading: portraitExpression(ids, frame.time, frame.pose, frame.expression?.viseme) };
      },
      buildFrame(frame) {
        const commands = [];
        for (const layer of bound) {
          if (patches.has(layer.id) && layer.id !== frame.reading.eyes && layer.id !== frame.reading.mouth) continue;
          layer.update(frame.time, frame.pose.still);
          commands.push(layer.command);
        }
        return commands;
      },
      dispose() { bound.length = 0; },
    };
  },
};

// A lost or unavailable WebGL context must not make the actor vanish. The
// fallback gently pivots only the already separated locks and tail.
function drawFlat(ctx, { layer, source, angle }) {
  const [x, y] = layer.rect;
  if (!angle) {
    ctx.drawImage(source, x, y);
    return;
  }
  const [rx, ry] = layer.path[0];
  ctx.save();
  try {
    ctx.translate(rx, ry);
    ctx.rotate(angle);
    ctx.drawImage(source, x - rx, y - ry);
  } finally {
    ctx.restore();
  }
}

function createSurface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function createMeshRenderer(width, height) {
  if (!globalThis.document) return null;
  const surface = createSurface(width, height);
  let renderer;
  try {
    renderer = new AvatarRenderer(surface, createSurface);
  } catch {
    surface.width = surface.height = 0;
    return null;
  }
  const gl = surface.getContext('webgl2');
  return {
    surface, gl, renderer,
    dispose() {
      renderer.dispose();
      surface.width = surface.height = 0;
      if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

/** Borrow decoded images keyed by layer id. The caller still owns the images. */
export function createReadingPortrait(manifest, images) {
  const registry = new PluginRegistry([readingPortraitPlugin]);
  let error;
  const session = new PluginSession(registry, { readingManifest: manifest, images }, event => {
    error = new Error(event.detail);
  });
  if (error) throw error;
  const { width, height, anchor } = manifest;
  const bounds = [0, 0, width, height];
  let gpu = createMeshRenderer(width, height);
  let disposed = false;
  return {
    width, height, anchor: [...anchor], scene: readingRegistration(manifest), hasNook: manifest.nook === 'nook.png',
    draw(ctx, pose = {}) {
      if (disposed) throw new Error('Reading portrait has been disposed.');
      const time = Number.isFinite(pose.seconds) ? Math.max(0, pose.seconds) : 0;
      const frame = { time, pose, expression: { viseme: pose.viseme } };
      if (gpu?.gl.isContextLost()) {
        gpu.dispose();
        gpu = null;
      }
      gpu?.renderer.begin(bounds, width, height);
      session.render(frame, gpu?.renderer ?? { draw: cmd => drawFlat(ctx, cmd) });
      if (error) throw error;
      // Copy immediately while the current premultiplied buffer is valid.
      if (gpu) ctx.drawImage(gpu.surface, 0, 0);
      return { ...frame.reading, renderer: gpu ? 'webgl2' : 'canvas2d' };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      session.dispose();
      gpu?.dispose();
      gpu = null;
    },
  };
}

/** Load a complete pack. Missing files reject the request, with no partially bound character. */
export async function loadReadingPortrait(baseUrl, { signal } = {}) {
  signal?.throwIfAborted();
  const dir = new URL(baseUrl, globalThis.document?.baseURI);
  if (!dir.pathname.endsWith('/')) dir.pathname += '/';
  const raw = await fetchJsonOptional(new URL('manifest.json', dir), globalThis.fetch, signal);
  if (!raw) throw new Error('Reading portrait is not installed.');
  const manifest = validateReadingManifest(raw);
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  const images = new Map();
  const release = () => {
    for (const image of images.values()) image.removeAttribute('src');
    images.clear();
  };
  signal?.throwIfAborted();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await Promise.all(manifest.layers.map(async layer => {
      const image = await loadImageFromSource(new URL(layer.file, dir), globalThis.Image, controller.signal,
        `Cannot load reading layer: ${layer.id}.`);
      if (controller.signal.aborted) image.removeAttribute('src');
      else images.set(layer.id, image);
    }));
    controller.signal.throwIfAborted();
    const portrait = createReadingPortrait(manifest, images);
    return {
      ...portrait,
      dispose() {
        portrait.dispose();
        release();
      },
    };
  } catch (error) {
    controller.abort();
    release();
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}
