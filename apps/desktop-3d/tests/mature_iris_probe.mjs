// Only injected into the isolated review harness when the private r18 iris candidate is selected.
// Geometry projects each eye's actual skinned iris/glints into this same WebGL camera; no inferred colour mask.
export async function probeMatureIris({model,view,canvas,pixels,fixed,windowGaze,parseGlbBrowser,evaluatePoseWorldMatrices}) {
  const source=await fetch('./mature-original.glb');
  if(!source.ok)throw Error('original Mature GLB missing');
  const original=parseGlbBrowser(await source.arrayBuffer()), skin=model.skins[0];
  const head=model.meshes.find(m=>m.name==='head_00001.002');
  const face=head?.primitives.find(p=>model.materials[p.mat].name==='Material_head.001');
  const lip=head?.primitives.find(p=>model.materials[p.mat].name==='DeepSeek_Mouth_LipSkin');
  if(!skin||!face||!lip)throw Error('r18 face geometry missing');
  const slotNames=skin.joints.map(i=>model.nodes[i].name), w=canvas.width,h=canvas.height;
  const gaze=(yaw,pitch)=>({yaw,pitch}), still=gaze(0,0), left=gaze(-.65,0),right=gaze(.65,0);
  const fixtures={centre:[still],left:[left],right:[right],up:[gaze(0,-.42)],down:[gaze(0,.42)],
    diagonal:[gaze(-.65,-.42)],reading:[fixed.gaze],window:[windowGaze],
    closed:[still,{blink:1,EA_blink:1}],closedRight:[right,{blink:1,EA_blink:1}],
    winkL:[still,{EA_blink_L:1,eyeBlinkLeft:1}],winkLRight:[right,{EA_blink_L:1,eyeBlinkLeft:1}],
    winkR:[still,{EA_blink_R:1,eyeBlinkRight:1}],winkRRight:[right,{EA_blink_R:1,eyeBlinkRight:1}],
    half:[still,{blink:.5,EA_blink:.5}],jaw:[still,{EA_aa:1}],jawRight:[right,{EA_aa:1}]};
  const pose=([g,s])=>({...fixed,gaze:g,blendShapes:{...fixed.blendShapes,blink:0,EA_blink:0,EA_blink_L:0,
    EA_blink_R:0,eyeBlinkLeft:0,eyeBlinkRight:0,jawOpen:0,EA_aa:0,...s}});
  const mv=(m,p)=>[0,1,2].map(a=>m[a]*p[0]+m[a+4]*p[1]+m[a+8]*p[2]+m[a+12]);
  const zn=2.45/Math.hypot(2.45,.1),yn=.1/Math.hypot(2.45,.1),tan=Math.tan(17*Math.PI/180),mh=model.height;
  const project=([x,y,z])=>{y-=.58*mh;z-=2.45*mh;const d=-(y*yn+z*zn);return [w/2+x*h/(2*d*tan),h/2-(y*zn-z*yn)*h/(2*d*tan)];};
  const regions={'eye.L':[Infinity,Infinity,-Infinity,-Infinity],'eye.R':[Infinity,Infinity,-Infinity,-Infinity],mouth:[Infinity,Infinity,-Infinity,-Infinity]};
  const centers={};
  for(const [name,f] of Object.entries(fixtures)){
    const p=pose(f), world=evaluatePoseWorldMatrices(model.nodes,p), sums={'eye.L':[0,0,0],'eye.R':[0,0,0]};
    for(const prim of [face,lip]){
      const mouth=prim===lip, morph=mouth&&p.blendShapes.EA_aa?lip.targets.find(t=>t.name==='EA_aa')?.posDelta:null;
      for(let vi=0;vi<prim.pos.length/3;vi++){
        const slot=prim.joints[vi*4], label=mouth?'mouth':slotNames[slot];
        if(!mouth&&!sums[label])continue;
        const point=Array.from(prim.pos.subarray(vi*3,vi*3+3),(v,k)=>v+(morph?.[vi*3+k]??0));
        const [x,y]=project(mv(world[skin.joints[slot]],mv(skin.ibms[slot],point)));
        if(!mouth){sums[label][0]+=x;sums[label][1]+=y;sums[label][2]++;}
        const b=regions[label];
        b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.max(b[2],x);b[3]=Math.max(b[3],y);
      }
    }
    for(const [label,sum] of Object.entries(sums))if(!sum[2])throw Error('no weighted '+label+' geometry');
    centers[name]=Object.fromEntries(Object.entries(sums).map(([key,[x,y,n]])=>[key,[x/n,y/n]]));
  }
  for(const b of Object.values(regions)){b[0]=Math.floor(b[0])-2;b[1]=Math.floor(b[1])-2;b[2]=Math.ceil(b[2])+2;b[3]=Math.ceil(b[3])+2;}
  const inside=([l,t,r,b],x,y)=>x>=l&&x<=r&&y>=t&&y<=b;
  function diff(a,b){
    const count={left:0,right:0,outside:0,mouth:0,total:0}; // anatomical left/right
    for(let j=0;j<a.length;j+=4){
      if(Math.max(Math.abs(a[j]-b[j]),Math.abs(a[j+1]-b[j+1]),Math.abs(a[j+2]-b[j+2]),Math.abs(a[j+3]-b[j+3]))<8)continue;
      const x=j/4%w,y=h-1-Math.floor(j/4/w);
      if(inside(regions['eye.L'],x,y))count.left++;else if(inside(regions['eye.R'],x,y))count.right++;else count.outside++;
      if(inside(regions.mouth,x,y))count.mouth++;count.total++;
    }return count;
  }
  const pairs={window:['reading','window'],left:['centre','left'],right:['centre','right'],up:['centre','up'],
    down:['centre','down'],diagonal:['centre','diagonal'],bothClosed:['closed','closedRight'],
    leftClosed:['winkL','winkLRight'],rightClosed:['winkR','winkRRight'],jawHeld:['jaw','jawRight'],
    jawOpens:['centre','jaw'],lidsClose:['centre','closed']};
  const counts={},controlNames=['centre','closed','half','winkL','winkR','jaw'],controls={},neutralDifference={};
  for(const [key,asset] of [['original',original],['candidate',model]]){
    view.setAsset(asset);await view.whenTexturesReady();
    const frames=Object.fromEntries(Object.entries(fixtures).map(([name,f])=>[name,pixels(pose(f))]));
    counts[key]=Object.fromEntries(Object.entries(pairs).map(([name,[a,b]])=>[name,diff(frames[a],frames[b])]));
    for(const name of controlNames){if(key==='original')controls[name]=frames[name];else neutralDifference[name]=diff(controls[name],frames[name]).total;}
  }
  const o=counts.original,c=counts.candidate;
  const both=n=>n.left>=6&&n.right>=6&&!n.outside&&!n.mouth;
  const signedDirections=Object.keys(regions).filter(k=>k!=='mouth').every(k=>{
    const [x,y]=centers.centre[k];return centers.left[k][0]<x-.5&&centers.right[k][0]>x+.5&&centers.up[k][1]<y-.3&&centers.down[k][1]>y+.3;
  });
  const pass=signedDirections&&['window','left','right','up','down','diagonal','jawHeld'].every(k=>both(c[k]))
    &&Object.values(neutralDifference).every(n=>n===0)&&o.window.left===0&&o.window.right===0
    &&!c.bothClosed.total&&!c.leftClosed.left&&c.leftClosed.right>=6&&!c.leftClosed.outside
    &&!c.rightClosed.right&&c.rightClosed.left>=6&&!c.rightClosed.outside
    &&o.jawOpens.mouth>0&&o.jawOpens.total===c.jawOpens.total&&c.jawOpens.mouth===c.jawOpens.total
    &&o.lidsClose.left>0&&o.lidsClose.right>0;
  return {pass,signedDirections,metric:'max RGBA >=8; anatomical eye regions from skinned vertices; two-pixel antialias margin',regions,neutralDifference,counts};
}
