// Stable IDs carried in the existing offscreen, depth-tested pointer pixel.
// Existing hosts can keep using the coarse part. Region tags are never inferred
// from a screen rectangle and never leave the local gesture controller.
const names=[
  ['head','crown'],['head','hair'],['head','fin'],
  ['body','torso'],['body','shoulder'],['body','sleeve'],['body','hand'],
  ['body','skirt'],['body','leg'],['body','foot'],['tail','shaft'],['tail','leaf'],['head','face'],
];
const table=new Map(), codes=new Map();
for(let i=0;i<names.length;i++)for(const [k,side] of [null,'L','R'].entries()){
  const [broadPart,region]=names[i], tag=(i*3+k+1)*4;
  table.set(tag,Object.freeze({broadPart,region,side}));
  codes.set(region+':'+(side??''),tag);
}
const tag=(region,side)=>codes.get(region+':'+(side??''))??0;
const sideOf=name=>name.match(/(?:^|[_. ])([LR])(?:[_. ]|$)/i)?.[1]?.toUpperCase()??null;
export function regionForCode(code,broadPart){
  const value=table.get(Math.round(code/4)*4);
  return value?.broadPart===broadPart?value:null;
}
function jointDetail(name, parent){
  const s=sideOf(name);
  if(/^(?:Q fluke\.|Aqua_fluke\.|tail_fluke_)/i.test(name))return tag('leaf',s);
  if(/^(?:j_opt_c_foxtail\d|aqua_caudal_\d|ds_whale_tail_\d|tail_0\d)/i.test(name))return tag('shaft');
  if(/(?:catEar\d|^finEar[_. ]|^aqua_fin_ear[_. ])/i.test(name))return tag('fin',s);
  if(/^(?:j_sec_hair|ds_hair_|ds_ahoge)/i.test(name))return tag('hair');
  if(/^(?:j_bip_c_head|head)$/i.test(name))return tag('crown');
  if(/(?:upper_?arm|lower_?arm)/i.test(name))return tag('sleeve',s);
  if(/(?:shoulder)/i.test(name))return tag('shoulder',s);
  if(/(?:^hand\.|_hand$|index|little|middle|thumb|ring)/i.test(name)&&s)return tag('hand',s);
  if(/(?:^foot\.|^toes\.|_(?:foot|toebase)$)/i.test(name))return tag('foot',s);
  if(/(?:upper_?leg|lower_?leg)/i.test(name))return tag('leg',s);
  if(/skirt|apron|ribbon_tail|fox.*bow/i.test(name))return tag('skirt',s);
  if(/chest|hips|spine|_bust|neck/i.test(name))return tag('torso',s);
  return parent;
}
export function createRegionBinding(nodes,skin){
  const cache=new Map();
  function node(i){
    if(cache.has(i))return cache.get(i);
    const n=nodes[i];if(!n)return 0;
    cache.set(i,0);const t=jointDetail(n.name??'',node(n.parent));cache.set(i,t);return t;
  }
  return {node,joints:(skin?.joints??[]).map(node)};
}

// The currently fitted Mature head and fins share one skinned primitive.
// Its distal left/right fins live in the same welded tissue island; cap,
// face trim and accessories have separate islands. This conservative distal
// subset was checked against the independently traced two-side attachment
// field. Leave an unknown or changed cut as ordinary head.
function matureFinTissue(p,owner,mat){
  const P=p.pos,F=p.idx,n=P.length/3;
  if(owner!=='Head'||mat!=='Material_head.001'||n!==9082||!F?.length)return null;
  const cluster=new Int32Array(n), byPosition=new Map();
  for(let i=0;i<n;i++){
    cluster[i]=i;
    const key=[0,1,2].map(k=>Math.round(P[3*i+k]*1e6)).join(',');
    const first=byPosition.get(key);if(first===undefined)byPosition.set(key,i);else cluster[i]=first;
  }
  function find(i){let j=i;while(cluster[j]!==j)j=cluster[j];while(cluster[i]!==j){const k=cluster[i];cluster[i]=j;i=k;}return j;}
  for(let i=0;i<F.length;i+=3){const a=find(F[i]);cluster[find(F[i+1])]=a;cluster[find(F[i+2])]=a;}
  const count=new Uint16Array(n),lo=new Float32Array(n),hi=new Float32Array(n);lo.fill(Infinity);hi.fill(-Infinity);
  for(let i=0;i<n;i++){const r=find(i),x=P[3*i];count[r]++;lo[r]=Math.min(lo[r],x);hi[r]=Math.max(hi[r],x);}
  let shell=-1;
  for(let i=0;i<n;i++)if(count[i]===3879&&lo[i]<-.185&&hi[i]>.185){if(shell!==-1)return null;shell=i;}
  if(shell<0)return null;
  const mark=new Uint8Array(n);let left=0,right=0;
  for(let i=0;i<n;i++)if(find(i)===shell){
    const x=P[3*i];if(x<-.125){mark[i]=tag('fin','L');left++;}else if(x>.125){mark[i]=tag('fin','R');right++;}
    else if(Math.abs(x)<.078&&P[3*i+2]>.012&&P[3*i+1]<1.464)mark[i]=tag('face',Math.abs(x)<.018?null:x<0?'L':'R');
  }
  return left===565&&right===555?mark:null;
}
export function detailedContactAttribute(p,ownerId,labels,binding,owner='',mat=''){
  const n=p.pos.length/3, res=new Uint8Array(n*3),weights=new Float32Array(3),votes=new Float32Array((names.length*3+1)*4+1);
  const fixed=binding.node(ownerId),ownerGroup=labels.node(ownerId);
  const fins=matureFinTissue(p,owner,mat);
  const hair=/^Material_hair$|(?:_|^)HAIR(?:_|$)|HairBack/i.test(mat);
  const qSurface=/^N00_/.test(mat)&&owner.includes('Original full body');
  const qFace=qSurface&&/Face_00_SKIN|FaceMouth|EyeIris|EyeWhite|FaceBrow|FaceEyelash|FaceEyeline|EyeHighlight/i.test(mat);
  const mMouth=owner==='Head'&&/^DeepSeek_Mouth_/.test(mat);
  const pointSide=(x,pad)=>Math.abs(x)<=pad?null:x<0?'L':'R';
  const cloth=/overskirt|skirt|bloomers|hem border|gold petal|linking arch|gold stems|rear ribbon|bias cut/i.test(owner);
  const earSide=/^Q05 ([LR]) fluted inner ear/i.exec(owner)?.[1]?.toUpperCase();
  const touched=[];
  for(let i=0;i<n;i++){
    weights.fill(0);let total=0;
    if(p.joints&&p.weights)for(let k=4*i;k<4*i+4;k++){
      const w=p.weights[k];if(!(w>0))continue;const j=p.joints[k];
      weights[labels.joints[j]??0]+=w;total+=w;
      const v=binding.joints[j]??0;if(!votes[v])touched.push(v);votes[v]+=w;
    }
    if(!total){weights[ownerGroup]=1;total=1;votes[fixed]=1;touched.push(fixed);}
    const h=weights[1],t=weights[2],b=weights[0],group=h>b&&h>=t?'head':t>b?'tail':'body';
    let best=0,maxWeight=0;
    for(const k of touched){if(table.get(k)?.broadPart===group&&votes[k]>maxWeight){maxWeight=votes[k];best=k;}votes[k]=0;}
    touched.length=0;
    if(group==='head'){
      if(fins?.[i])best=fins[i];
      else if(earSide)best=tag('fin',earSide);
      else if(qFace||mMouth)best=tag('face',(qFace||p.joints)?pointSide(p.pos[i*3],.026):null);
      else if(hair&&table.get(best)?.region!=='fin')best=tag('hair',(qSurface||p.joints)?pointSide(p.pos[i*3],.038):null);
    }else if(group==='body'&&cloth)best=tag('skirt',table.get(best)?.side??null);
    res[i*3]=Math.round(255*h/total);res[i*3+1]=Math.round(255*t/total);res[i*3+2]=best;
  }
  return res;
}
