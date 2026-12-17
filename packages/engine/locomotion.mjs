// Horizontal distance and local contact coordinates share one unit (stage height).
// Payloads for painting a frame belong to the character, never to the scheduler.
export function validateTravel(kind, samples) {
  if (!['ground', 'hop', 'float'].includes(kind) || !Array.isArray(samples) ||
      samples.length < 2 || samples[0]?.travel !== 0 || !(samples.at(-1)?.travel > 0)) {
    throw new TypeError('A motion needs a supported kind and a path starting at zero.');
  }
  let previous = new Map();
  let last = 0;
  let airborne = false;
  for (let i = 0; i < samples.length; i++) {
    const { ms, travel, contacts = {} } = samples[i];
    if (!Number.isFinite(ms) || ms <= 0 || !Number.isFinite(travel) || travel < last ||
        !contacts || typeof contacts !== 'object' || Array.isArray(contacts)) {
      throw new TypeError('Invalid motion sample at ' + i);
    }
    const current = new Map();
    let held = false;
    for (const [name, point] of Object.entries(contacts)) {
      if (!name || !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) {
        throw new TypeError('Invalid contact at ' + i);
      }
      const [x, y] = point;
      const planted = previous.get(name);
      if (planted) {
        if (Math.abs(travel + x - planted[0]) > 1e-6 || Math.abs(y - planted[1]) > 1e-6) {
          throw new RangeError('Sliding contact ' + name + ' at ' + i);
        }
        held = true;
      }
      current.set(name, planted ?? [travel + x, y]);
    }
    if (!current.size) airborne = true;
    if (kind === 'ground' && (!current.size || (i > 0 && !held))) {
      throw new RangeError('Missing ground support at ' + i);
    }
    if (kind === 'hop' && (i === 0 || i === samples.length - 1) && !current.size) {
      throw new RangeError('Hops need takeoff and landing contacts.');
    }
    previous = current;
    last = travel;
  }
  if (kind === 'hop' && !airborne) throw new RangeError('Hop has no flight phase.');
  return samples;
}

// Sprite authors measure horizontal motion in design widths, positive in the
// direction of travel. Contacts are relative to the pivot. The final pose of
// each cycle is the first cell at the next origin, including its planted feet.
export function spriteCycle(clip) {
  const { kind, direction, samples, distance } = clip.gait;
  if (!clip.mirrorable || ![-1, 1].includes(direction) ||
      !Array.isArray(samples) || samples.length !== clip.frames.length ||
      !samples.length || samples.length > 256 || !Number.isFinite(distance) || distance <= 0) {
    throw new TypeError('Invalid sprite gait or frame count.');
  }
  const cycle = samples.map(({ travel, floor, contacts }, frame) => {
    if (!Number.isFinite(floor) || floor < 0 || floor > 1) {
      throw new RangeError('Expected a floor fraction of the cropped cell.');
    }
    return { frame, travel, floor, contacts, ms: 1000 / clip.fps };
  });
  cycle.push({ ...cycle[0], travel: distance });
  return validateTravel(kind, cycle);
}

export function spriteLocomotion(id, clip, scale) {
  const cycle = spriteCycle(clip);
  return {
    id, domain: 'locomotion', apiVersion: 1, kind: clip.gait.kind,
    plan({ lively, short }) {
      const loops = short ? 1 : lively ? 3 : 2;
      const count = clip.frames.length;
      return Array.from({ length: loops * count + 1 }, (_, index) => {
        const { frame, floor, contacts = {}, ms, travel } = cycle[index % count];
        return {
          frame, floor: floor * clip.frames[frame].rect[3],
          travel: (Math.floor(index / count) * cycle.at(-1).travel + travel) * scale,
          ms: lively ? ms * 0.8 : ms,
          contacts: Object.fromEntries(Object.entries(contacts).map(([key, [x, y]]) =>
            [key, [x * scale, y * scale]])),
        };
      });
    },
  };
}

/** Compile once at the composition root. A broken gait cannot move another pet. */
export function createLocomotionRegistry(plugins, onError) {
  const entries = new Map();
  for (const plugin of plugins) {
    const { id, domain, apiVersion, kind, plan } = plugin;
    if (domain !== 'locomotion' || apiVersion !== 1 || typeof id !== 'string' || !id ||
        entries.has(id) || typeof plan !== 'function') {
      throw new TypeError('Expected a unique locomotion plugin, API v1.');
    }
    entries.set(id, null);
    try {
      const variants = [false, true].map(lively => {
        const scores = [false, true].map(short => {
          const samples = validateTravel(kind, plan({ lively, short }));
          return Object.freeze(samples.map(sample => Object.freeze({ ...sample })));
        });
        if (scores[1].at(-1).travel > scores[0].at(-1).travel) throw new RangeError('Longer short path.');
        return scores;
      });
      entries.set(id, (lively, short = false) => variants[+lively][+short]);
    } catch (error) {
      onError?.(id, error);
    }
  }
  return Object.freeze({
    has: id => !!entries.get(id),
    get: (id, lively, short = false) => entries.get(id)?.(lively, short) ?? null,
  });
}
