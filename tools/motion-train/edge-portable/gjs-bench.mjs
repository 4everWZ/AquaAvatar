import GLib from 'gi://GLib';
import {DT,stages,validate,snap,outcomes,check} from './scenario.mjs';
const now=()=>Number(GLib.get_monotonic_time());
const read=path=>{const [ok,bytes]=GLib.file_get_contents(path);if(!ok)throw Error('cannot read '+path);return new TextDecoder('utf-8').decode(bytes);};
const fields=(text,keys)=>Object.fromEntries(keys.map(k=>[k,Number(text.match(new RegExp('^'+k+':\\s*(\\d+)','m'))?.[1]??NaN)]));
function resources(){
 const stat=read('/proc/self/stat');const arr=stat.slice(stat.lastIndexOf(')')+2).trim().split(/\s+/);
 return {...fields(read('/proc/self/status'),['VmRSS','VmHWM','Threads']),cpuTicks:Number(arr[11])+Number(arr[12]),atUs:now(),
   ...fields(read('/proc/meminfo'),['MemAvailable','SwapFree'])};
}
function gate(){const s=resources();check(Number.isFinite(s.MemAvailable)&&s.MemAvailable>=1048576,'board memory below 1GiB');return s;}
function stats(us){
 const s=us.slice().sort((a,b)=>a-b), pct=p=>s[Math.min(s.length-1,Math.ceil(s.length*p)-1)]/1000;
 return {n:s.length,p50Ms:pct(.5),p95Ms:pct(.95),p99Ms:pct(.99),maxMs:s[s.length-1]/1000,meanMs:s.reduce((a,b)=>a+b,0)/s.length/1000};
}
const clk=Number(GLib.getenv('AQUA_CLK_TCK'));
check(Number.isFinite(clk)&&clk>0,'CLK_TCK required');
const cpu=(a,b)=>100*((b.cpuTicks-a.cpuTicks)/clk)/((b.atUs-a.atUs)/1e6);
const pre=gate();
const importStart=now();
const runtime=await import('./packages/motion-engine/index.mjs');
const contract=await import('./packages/contracts/motion.mjs');
const importMs=(now()-importStart)/1e3;
const parseStart=now();
const navigationWeights=JSON.parse(read('navigation-policy.json'));
const parseNavMs=(now()-parseStart)/1e3;
const options={navigationWeights,restYaw:0};
const constructStart=now();
const cold=runtime.createMotionEngine(options);
const constructMs=(now()-constructStart)/1e3;
stages[0].enter(cold);
const a=now(),first=cold.step(DT),b=now();
const coldFirstStepMs=(b-a)/1000;
validate(cold,first,runtime.mapPoseToChibiV1Rig(first),contract.validatePoseFrame(runtime.toContractPoseFrame(first)),null);
const calibration=[];
for(let i=0;i<4000;i++){const t=now(),u=now();calibration.push(u-t);}
const overhead=stats(calibration);
const warm=runtime.createMotionEngine(options),warmStart=now();
let warmN=0;
for(const stage of stages){
 stage.enter(warm);
 for(let i=0;i<stage.n;i++){
  const frame=warm.step(DT);runtime.mapPoseToChibiV1Rig(frame);contract.validatePoseFrame(runtime.toContractPoseFrame(frame));warmN++;
 }
 gate();
}
const warmupMs=(now()-warmStart)/1e3;
const engine=runtime.createMotionEngine(options);
let prev=null,records=[],allStep=[],allTick=[],allLate=[],totalMissed=0;
const testBefore=gate(),measurementStart=now();
let deadline=measurementStart;
for(const stage of stages){
 stage.enter(engine);
 const stepUs=[],tickUs=[],lateUs=[],before=gate();
 let last=null,misses=0;
 for(let i=0;i<stage.n;i++){
  const start=now(),frame=engine.step(DT),mid=now();
  const rig=runtime.mapPoseToChibiV1Rig(frame),c=contract.validatePoseFrame(runtime.toContractPoseFrame(frame));
  validate(engine,frame,rig,c,prev);const end=now();
  stepUs.push(mid-start);tickUs.push(end-start);
  prev=frame;
  deadline+=1e6*DT;
  const left=deadline-now();
  if(left>0)GLib.usleep(Math.floor(left));
  else misses++;
  lateUs.push(Math.max(0,now()-deadline));
  if((i+1)%60===0)gate();
 }
 last=snap(prev,engine);
 const after=gate();
 totalMissed+=misses;
 allStep.push(...stepUs);allTick.push(...tickUs);allLate.push(...lateUs);
 records.push({name:stage.name,n:stage.n,last,step:stats(stepUs),stepRigContractAndValidation:stats(tickUs),
  processCpuPercentOneCore:cpu(before,after),elapsedSeconds:(after.atUs-before.atUs)/1e6,resourceBefore:before,resourceAfter:after,
  deadlineMissed:misses,lateWake:stats(lateUs),rawStepUs:stepUs});
}
const testAfter=gate(),behavior=outcomes(records);
const result={scope:'portable GJS CPU only, original neural arithmetic/constraints; canonical rig mapping not mesh skinning/render',profile:engine.metadata,
 cold:{importMs,parseNavMs,constructMs,firstStepMs:coldFirstStepMs},overhead,warmup:{ticks:warmN,ms:warmupMs},
 pre,testBefore,testAfter,elapsedSeconds:(testAfter.atUs-testBefore.atUs)/1e6,processCpuPercentOneCore:cpu(testBefore,testAfter),
 overall:{step:stats(allStep),stepRigContractAndValidation:stats(allTick),lateWake:stats(allLate),deadlineMissed:totalMissed},behavior,records};
print(JSON.stringify(result));
