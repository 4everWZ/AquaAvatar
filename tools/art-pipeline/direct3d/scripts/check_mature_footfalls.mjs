/** Offline repeatable same-rig Mature footfall comparison.
 * No browser, native window, renderer, trained service, or model replacement.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {parseArgs} from "node:util";
import {spawnSync} from "node:child_process";
import {bindCompleteShoes} from "./shoe_binding.mjs";

const {values:args}=parseArgs({options:{
  repo:{type:"string"}, models:{type:"string"}, out:{type:"string"},
  blender:{type:"string"}, cases:{type:"string",default:"short"},
  mode:{type:"string",default:"both"}, travel:{type:"string",default:".8020114"}
}});
if (!args.repo || !args.out || !args.blender || !(args.models || process.env.AQUA_REVIEW_MODELS))
  throw Error("Usage: --repo DIR --models DIR (or AQUA_REVIEW_MODELS) --out NEW_DIR --blender EXE [--cases short|all|+X] [--mode both|control|candidate]");
const repo=fs.realpathSync(args.repo),models=fs.realpathSync(args.models||process.env.AQUA_REVIEW_MODELS);
const blender=fs.realpathSync(args.blender),output=path.resolve(args.out);
if (fs.existsSync(output)) throw Error("Output already exists");
const all=["+X","-X","slow","interrupt","diagonal","redirect","cancel-burst"];
const cases=args.cases==="all"?all:args.cases==="short"?["+X","redirect"]:[args.cases];
if (!cases.every(x=>all.includes(x)) || !["both","candidate","control"].includes(args.mode))
  throw Error("Invalid cases/mode");
const travel=Number(args.travel);
if (!(travel>=.15 && travel<=2)) throw Error("Finite bounded logical travel required");

const load=rel=>import(pathToFileURL(path.join(repo,rel)).href);
const rt="packages/aqua-avatar-runtime/src/";
const {parseGlbBrowser}=await load(rt+"preview_gl.mjs");
const {evaluatePoseWorldMatrices:fk,getGroundNeutralFootCalibration,createCaudalFrameLimiter}=await load(rt+"pose_rotations.mjs");
const {footSkinSamples,skinSoleWitness,registerSolePatches}=await load(rt+"sole_probe.mjs");
const {createMotionEngine}=await load("packages/motion-engine/index.mjs");
const asset=parseGlbBrowser(fs.readFileSync(path.join(models,"mature.glb")));
const navigationWeights=JSON.parse(fs.readFileSync(path.join(models,"navigation-policy.json"),"utf8"));
const rest=fk(asset.nodes,{}),cal=getGroundNeutralFootCalibration(asset.nodes);
const feet=asset.nodes.filter(n=>/^foot\.[LR]$/.test(n.name)).map(n=>n.i).sort((a,b)=>rest[a][12]-rest[b][12]);
if(!cal || !cal.legs || cal.drapeRoots!==0 || feet.length!==2 ||
   !Object.values(cal.legs).every(v=>v.length>=.70&&v.length<=.85))
  throw Error("expected actual measured Mature rig with footfall calibration");
const ids=feet.map(i=>[asset.nodes[asset.nodes[i].parent].parent,asset.nodes[i].parent,i]);
const shoes=bindCompleteShoes(asset,rest,feet);
const counts=shoes.map(x=>x.terms.length),triangles=shoes.map(x=>x.triangles);
const samples=footSkinSamples(asset,{L:feet[0],R:feet[1]},m=>/patent shoes|Shoes_01_CLOTH/i.test(m?.name??""));
const pos=(w,i)=>[w[i][12],w[i][13],w[i][14]];
const sections=feet.map((i,k)=>{
  const toe=asset.nodes.findIndex(n=>n.parent===i&&/toe/i.test(n.name));
  if(toe<0)throw Error("missing actual toe axis");
  return registerSolePatches(samples[k===0?"L":"R"],rest,pos(rest,toe).map((x,j)=>x-pos(rest,i)[j]),.003);
});
const qtl=(a,p)=>a.length?a.sort((x,y)=>x-y)[Math.floor((a.length-1)*p)]:null;
const dist=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
const roles=["L","R"],dt=1/60;
const worldPoint=(p,f)=>[p[0]+cal.scale*f.rootPosition[0],p[1],p[2]+cal.scale*f.rootPosition[2]];
fs.mkdirSync(output);
const helper=fileURLToPath(new URL("shoe_overlap.py",import.meta.url));

function evaluate(scenario,candidate){
  const goal=[(scenario==="-X"?-1:1)*travel/2,0,scenario==="diagonal"?travel*.25:0];
  const start=goal.map(v=>-v);
  const e=createMotionEngine({navigationWeights,restYaw:0,horizontalNavigationLimit:64,routeSupportEnabled:true});
  if (!e.setRouteSupportFeet(cal,undefined,candidate)) throw Error("route calibration rejected");
  const limiter=createCaudalFrameLimiter(asset,{swingSoleClearance:true});
  e.relocate(start);
  e.setIntent({prompt:"idle",spatialTarget:start});
  for(let i=0;i<27;i++)limiter.apply(e.step(dt),dt);
  e.setIntent({prompt:"慢慢走去看看",urgency:scenario==="slow"?.12:.35,mood:"curious",
    spatialTarget:goal,gazeTarget:[goal[0],.49,goal[2]]});
  const geometry=[],trace=[],landings=[],intervals=[],spacing=[],drift=[];
  let old=null,settled=null,interrupt=null,loss=0,afterSwings=0,travelSeen=false,minKnee=Infinity,
    kneeNegativeFrames=0,maxAnkleStep=0,maxHipStep=0,maxRootStep=0,maxYawStep=0,
    minPlantedSole=Infinity,maxPlantedAnkleError=0;
  for(let i=0;i<540;i++){
    let f=e.step(dt);
    if(["interrupt","redirect","cancel-burst"].includes(scenario)&&interrupt===null&&
       f.routeSupport?.phase==="travel"&&Math.abs(f.rootPosition[0]-start[0])>travel*.40){
      interrupt=i;
      if(scenario==="redirect")
        e.setIntent({prompt:"慢慢走去看看",urgency:.35,spatialTarget:start,gazeTarget:[start[0],.49,start[2]]});
      else {
        const p=[f.rootPosition[0],0,f.rootPosition[2]];
        if(!e.interruptGroundRoute(p))throw Error("explicit ground interrupt rejected");
        e.setIntent({prompt:"idle",spatialTarget:p});
      }
    }
    if(scenario==="cancel-burst"&&interrupt!==null&&i-interrupt>=1&&i-interrupt<=10){
      const p=[f.rootPosition[0],0,f.rootPosition[2]];
      e.noteTouch("body");
      e.interruptGroundRoute(p);
      e.setIntent({prompt:"idle",spatialTarget:p});
    }
    f=limiter.apply(f,dt);
    const w=fk(asset.nodes,f),actual=[],hips=[],soles=[],planted=[],ankleError=[],kneeOut=[];
    const surface=shoes.map(s=>s.terms.map(t=>skinSoleWitness(t,w)));
    geometry.push(Buffer.from(Float32Array.from(surface.flat(2)).buffer));
    for(let j=0;j<2;j++){
      const side=roles[j],sign=j===0?-1:1,foot=f.footContacts[side],hip=pos(w,ids[j][0]),kn=pos(w,ids[j][1]),ankle=pos(w,ids[j][2]);
      actual.push(worldPoint(ankle,f));hips.push(worldPoint(hip,f));planted.push(foot.planted);
      const bind=cal.legs[side].ankle;
      const wanted=[bind[0]+(foot.x-f.rootPosition[0]-sign*cal.half)*cal.scale,
        bind[1]+(foot.y-Math.max(0,f.rootPosition[1]))*cal.scale,bind[2]+(foot.z-f.rootPosition[2])*cal.scale];
      ankleError.push(dist(ankle,wanted));
      const chord=ankle.map((v,k)=>v-hip[k]),knee=kn.map((v,k)=>v-hip[k]);
      const along=knee.reduce((s,v,k)=>s+v*chord[k],0)/chord.reduce((s,v)=>s+v*v,0);
      const pole=knee.map((v,k)=>v-along*chord[k]);
      kneeOut.push(sign*(pole[0]*Math.cos(f.rootYaw)-pole[2]*Math.sin(f.rootYaw)));
      soles.push([...sections[j].heel,...sections[j].forefoot].map(t=>worldPoint(skinSoleWitness(t,w),f)));
      if(foot.planted){
        minPlantedSole=Math.min(minPlantedSole,...surface[j].map(v=>v[1]));
        maxPlantedAnkleError=Math.max(maxPlantedAnkleError,ankleError[j]);
      }
    }
    minKnee=Math.min(minKnee,...kneeOut);
    if(Math.min(...kneeOut)<-.0001)kneeNegativeFrames++;
    if(!planted.some(Boolean))loss++;
    const speed=Math.hypot(f.rootVelocity[0],f.rootVelocity[2]),phase=f.routeSupport?.phase;
    if(phase==="travel"&&speed>.25){
      travelSeen=true;
      spacing.push(Math.abs((actual[0][0]-actual[1][0])*Math.sin(f.rootYaw)+(actual[0][2]-actual[1][2])*Math.cos(f.rootYaw)));
    }
    for(let j=0;j<2;j++){
      if(!old)continue;
      maxAnkleStep=Math.max(maxAnkleStep,dist(actual[j],old.actual[j]));
      maxHipStep=Math.max(maxHipStep,dist(hips[j],old.hips[j]));
      if(planted[j]&&!old.planted[j]){
        if(phase==="travel"&&speed>.25&&landings.at(-1)?.phase==="travel"&&landings.at(-1)?.speed>.25)
          intervals.push((i-landings.at(-1).tick)*dt);
        landings.push({tick:i,side:roles[j],speed,phase});
      }
      if(old.planted[j]&&!planted[j]&&speed<.025&&travelSeen)afterSwings++;
      if(phase==="travel"&&speed>.25&&planted[j]&&old.planted[j])
        for(let k=0;k<soles[j].length;k++)
          drift.push(Math.hypot(soles[j][k][0]-old.soles[j][k][0],soles[j][k][2]-old.soles[j][k][2]));
    }
    if(old){
      maxRootStep=Math.max(maxRootStep,dist(f.rootPosition,old.root));
      maxYawStep=Math.max(maxYawStep,Math.abs(f.rootYaw-old.yaw));
    }
    trace.push({tick:i,root:f.rootPosition,yaw:f.rootYaw,speed,phase,foot:f.footContacts,actual,kneeOut});
    if(f.routeSupport?.settled&&settled===null)settled=i;
    old={actual,hips,soles,planted,root:f.rootPosition,yaw:f.rootYaw};
    if(settled!==null&&i>settled+60)break;
  }
  const result={scenario,candidate,frames:trace.length,start,goal,interrupt,settled,
    finalRoot:trace.at(-1).root,dualFlightFrames:loss,afterSwings,landings,
    medianIntervalS:qtl(intervals,.5),bodyForwardAnkleSpacingP95M:qtl(spacing,.95),
    plantedSoleDriftP95M:qtl(drift,.95),minPlantedSoleM:minPlantedSole,
    maxPlantedAnkleErrorM:maxPlantedAnkleError,minKneePoleM:minKnee,kneeNegativeFrames,
    maxAnkleStepM:maxAnkleStep,maxHipStepM:maxHipStep,maxRootStepM:maxRootStep,maxYawStepRad:maxYawStep,trace};
  // Private single-case buffer, only one case at a time and removed immediately
  // after Blender gives real triangle evidence. No raw per-frame file in result.
  const scratch=fs.mkdtempSync(path.join(output,"scratch-"));
  const paths=["vertices.f32","manifest.json","result.json"].map(n=>path.join(scratch,n));
  try {
    fs.writeFileSync(paths[0],Buffer.concat(geometry));
    fs.writeFileSync(paths[1],JSON.stringify({frames:trace.length,counts,triangles}));
    const run=spawnSync(blender,["-b","-t","1","--python",helper,"--",paths[1],paths[2]],
      {encoding:"utf8",maxBuffer:2e6,timeout:120000,windowsHide:true});
    if(run.status!==0||!fs.existsSync(paths[2]))
      throw Error("Blender shoe validation failed: "+(run.stderr||run.stdout||run.error||"unknown").slice(-2000));
    result.surface=JSON.parse(fs.readFileSync(paths[2],"utf8"));
    if(result.surface.frames!==trace.length)throw Error("surface frame count mismatch");
    if(result.surface.firstOverlap)result.surface.firstOverlap.pose=trace[result.surface.firstOverlap.tick];
    return result;
  } finally {
    for(const p of paths)if(fs.existsSync(p))fs.unlinkSync(p);
    fs.rmdirSync(scratch);
  }
}
const result={schema:"mature-footfall-sampled-shoe-v1",source: {rig:cal,model:path.basename("mature.glb"),
  navigationPolicy:"navigation-policy.json",shoeVertexCounts:counts,shoeTriangleCounts:triangles.map(x=>x.length)},
  dt,travel,scope:"actual runtime FK and all indexed shoe surfaces via f32 BVH at 60Hz; no swept solid / no native receipt",cases:[]};
try {
  for(const candidate of args.mode==="both"?[false,true]:[args.mode==="candidate"])for(const scenario of cases){
    const r=evaluate(scenario,candidate);result.cases.push(r);
    console.log(JSON.stringify({scenario,candidate,settled:r.settled,frames:r.frames,overlapFrames:r.surface.overlapFrames,trianglePairs:r.surface.trianglePairs}));
  }
  fs.writeFileSync(path.join(output,"report.json"),JSON.stringify(result));
} catch(error) {
  fs.writeFileSync(path.join(output,"failure.json"),JSON.stringify({error:String(error),completed:result.cases}));
  throw error;
}
