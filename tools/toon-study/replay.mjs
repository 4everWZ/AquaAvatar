// Bake the same target sequence for fixed-camera Blender and WebView checks.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createMotion } from '../../plugins/toon/motion.mjs';
import { articulateFace } from '../../plugins/toon/face.mjs';

const base = resolve(process.argv[2] || '.local/turn-study/3d');
const pivots = JSON.parse(await readFile(new URL('../../characters/dafeiyu/mature-pivots.json', import.meta.url)));
const motion = createMotion(pivots);
const frames = [];
const fps = 30;
function hold(n, x, y = 0) {
  for (let j = 0; j < n; j++) {
    const elapsed = frames.length / fps;
    const pose = motion.update(1 / fps, {x, y}, elapsed);
    frames.push({ ...articulateFace(pose, pivots), target: [x, y] });
  }
}
hold(10, 0);
hold(2, .5);
hold(13, 0);
hold(26, -.35, -.22);
hold(95, -1);
hold(78, 0);
hold(96, 1);
hold(16, .48, .25);
hold(27, -.49, -.26);
hold(85, 0);
await mkdir(base, { recursive: true });
await writeFile(resolve(base, 'poses.json'), JSON.stringify({ fps, frames }));
console.log(frames.length, 'poses at', fps, 'Hz');
for (let i=0; i < frames.length; i+=15) {
  console.log(i+1, Object.values(frames[i].angles).map(v=>Math.round(v * 180/Math.PI)).join('/'));
}
