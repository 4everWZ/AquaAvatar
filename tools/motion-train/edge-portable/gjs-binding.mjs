import GLib from 'gi://GLib';
import {parse,prepare,tick,witness,stats,arrays,check,DT} from './binding-harness.mjs';
const now=()=>Number(GLib.get_monotonic_time());
const readBytes=p=>{const [ok,b]=GLib.file_get_contents(p);if(!ok)throw Error('file read failed');return b;};
const read=p=>new TextDecoder().decode(readBytes(p));
function mem(){
 const status=read('/proc/self/status');
 return Object.fromEntries(['VmHWM','VmRSS','Threads'].map(k=>[k,Number(status.match(new RegExp('^'+k+':\\s*(\\d+)','m'))?.[1]??NaN)]));
}
const manifest=JSON.parse(read('geometry-manifest.json'));
check(manifest.complete===true,'incomplete preparation stage');
const form=ARGV[0];check(['chibi','mature'].includes(form),'one recognized form');
let t=now(),bytes=readBytes(form+'.glb'),readMs=(now()-t)/1000;
t=now();const a=parse(bytes,form,true),decodeMs=(now()-t)/1000;bytes=null;
const memoryAfterParse=mem(),typedBytes=arrays(a);
const b=prepare(a,now),memoryAfterCache=mem();
const stages=JSON.parse(read('poses.json'));
const warm=stages[0],cal=[];
for(let i=0;i<2000;i++){const x=now(),y=now();cal.push(y-x);}
t=now();for(const raw of warm.frames)tick(b,raw,now);const warmupMs=(now()-t)/1000;
let deadline=now(),checkpoints={},records=[];
for(const stage of stages.slice(1)){
 const values={limiter:[],world:[],palette:[],support:[],total:[]};
 let r,raw,missed=0,computeOverBudget=0;
 const before=mem(),start=now();
 for(raw of stage.frames){
   r=tick(b,raw,now);if(r.us.total>DT*1e6)computeOverBudget++;
   for(const k of Object.keys(values))values[k].push(r.us[k]);
   deadline+=DT*1e6;const left=deadline-now();if(left>0)GLib.usleep(Math.floor(left));else missed++;
 }
 const after=mem(),elapsedMs=(now()-start)/1000;
 const results=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,stats(v)]));
 records.push({stage:stage.name,ticks:stage.frames.length,elapsedMs,missed,schedulingMisses:missed,computeOverBudget,results,rawUs:values,before,after});
 checkpoints[stage.name]=witness(r,raw);
}
print(JSON.stringify({form,scope:'geometry-only real parser, default caudal limiter, world matrices, ordinary bone palette, actual sampled shoe projection and activity anchors; no raster or full mesh skin evaluation',
 timingDefinition:{clock:'GLib monotonic microseconds',rawCompute:'limiter, full FK, palette, supports and measured total before finite checks; no raster',scheduleMiss:'cumulative deadline reached before sleeping, includes checks and scheduling',budgetMs:DT*1000},sourceCounts:{nodes:a.nodes.length,joints:a.skins[0].joints.length,primitives:a.meshes.flatMap(m=>m.primitives).length},
 readMs,decodeMs,geometryTypedArrayBytes:typedBytes,coldCache:{tailMs:b.tailCacheMs,limiterMs:b.limiterInitMs,soleMs:b.soleCacheMs,soleSamples:{L:b.soles.L.length,R:b.soles.R.length}},
 memoryAfterParse,memoryAfterCache,warmupMs,overhead:stats(cal),records,checkpoints,finalMemory:mem()}));
