import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const [repo,out]=process.argv.slice(2);
if (!repo || !out) throw Error('usage: node prepare.mjs REPO STAGING_DIR');
fs.mkdirSync(out,{recursive:false});
const files=['packages/motion-engine/index.mjs','packages/motion-engine/intent_encoder.mjs','packages/motion-engine/neural_policy.mjs','packages/motion-engine/constraints.mjs','packages/motion-engine/rig_adapter.mjs','packages/motion-engine/tail_control.mjs','packages/motion-engine/touch_response.mjs','packages/contracts/motion.mjs'];
const old="import defaultWeights from './weights.json' with { type: 'json' };";
const next="import defaultWeights from './body-weight-data.mjs';";
for (const rel of files) {
 const src=fs.readFileSync(path.join(repo,rel));
 const dst=path.join(out,rel);
 fs.mkdirSync(path.dirname(dst),{recursive:true});
 if (rel.endsWith('neural_policy.mjs')) {
   const s=src.toString('utf8'); assert.equal(s.split(old).length,2);
   fs.writeFileSync(dst,s.replace(old,next));
   assert.deepEqual(Buffer.from(fs.readFileSync(dst,'utf8').replace(next,old)),src);
 } else fs.copyFileSync(path.join(repo,rel),dst);
}
const body=fs.readFileSync(path.join(repo,'packages/motion-engine/weights.json'),'utf8');
const parsed=JSON.parse(body);
fs.writeFileSync(path.join(out,'packages/motion-engine/body-weight-data.mjs'),'export default '+body+';\n');
fs.copyFileSync(path.join(repo,'.local/models/navigation-policy.json'),path.join(out,'navigation-policy.json'));
for(const file of ['scenario.mjs','gjs-bench.mjs']) fs.copyFileSync(new URL(file,import.meta.url),path.join(out,file));
const exportedWeights = await import(pathToFileURL(path.resolve(out, 'packages/motion-engine/body-weight-data.mjs')));
assert.deepEqual(exportedWeights.default, parsed);
console.log(JSON.stringify({copiedSources:files.length,semanticChanges:[old+' -> '+next],bodyJsonBytes:Buffer.byteLength(body),navJsonBytes:fs.statSync(path.join(out,'navigation-policy.json')).size}));
