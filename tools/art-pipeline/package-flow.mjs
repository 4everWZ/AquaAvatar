import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { hairPhysics } from './cubism-hair.mjs';
import { performanceMotion } from './performance-motion.mjs';

const root = resolve(process.argv[2]);
const source = resolve(root, 'model');
const out = resolve(root, 'runtime');
const manifest = 'AquaFlow.model3.json';
const model = JSON.parse(await readFile(resolve(source, manifest), 'utf8'));
const { Moc, Textures, DisplayInfo } = model.FileReferences;
const files = [Moc, ...Textures, DisplayInfo];
if (files.some(file => !/^[\w-]+(?:\.4096\/texture_\d+\.png|\.moc3|\.cdi3\.json)$/.test(file))) {
  throw new Error('Unexpected Cubism asset path');
}
const Physics = 'Hair.physics3.json';
const File = 'Watch.motion3.json';
const physics = hairPhysics();
const motion = performanceMotion();
const Motions = { Watch: [{ File, FadeInTime: 0, FadeOutTime: 0 }] };
model.FileReferences = { Moc, Textures, DisplayInfo, Physics, Motions };

await mkdir(out);
for (const file of files) {
  const target = resolve(out, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(source, file), target);
}
for (const [file, contents] of [[Physics, physics], [File, motion], [manifest, model]]) {
  await writeFile(resolve(out, file), JSON.stringify(contents));
}
