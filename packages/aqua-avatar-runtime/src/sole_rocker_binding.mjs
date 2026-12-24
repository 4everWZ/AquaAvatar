// Optional once per model/asset epoch. Authoritative, finite, explicit shoe materials;
// other characters and unknown rigs should keep the established unmodified solver.
import {evaluatePoseWorldMatrices,getGroundNeutralFootCalibration} from './pose_rotations.mjs';
import {footSkinSamples,skinSoleWitness} from './sole_probe.mjs';
const rockerCache=new WeakMap();
export function bindSoleRocker(asset,makeProfile){
 // This optional witness uses the compact browser GLB representation. The
 // public TS skin renderer also prepares tail samples, using GlbNode.index
 // and inverseBindMatrices; unsupported inputs must leave the rocker off.
 const nodes=asset?.nodes,skin=asset?.skins?.[0];
 if(!Array.isArray(nodes)||!Array.isArray(skin?.ibms)||!Array.isArray(asset.meshes)||
    !Array.isArray(asset.materials)||typeof makeProfile!=='function')return null;
 const shoe=m=>/patent shoes|Shoes_01_CLOTH/i.test(m?.name??'');
 if(!asset.meshes.some(m=>m.primitives.some(p=>p.pos&&p.joints&&p.weights&&shoe(asset.materials[p.mat]))))return null;
 const old=rockerCache.get(asset);if(old?.makeProfile===makeProfile)return old.binding;
 const cal=getGroundNeutralFootCalibration(asset.nodes);if(!cal?.legs)return null;
 const ss=['L','R'],rest=evaluatePoseWorldMatrices(nodes,{}),feet=nodes.flatMap((n,i)=>/^(foot\.[LR]|J_Bip_[LR]_Foot)$/.test(n.name)?[i]:[]);
 if(feet.length!==2||feet.some(i=>!Number.isFinite(rest[i]?.[12])))return null;
 feet.sort((a,b)=>rest[a][12]-rest[b][12]);
 const ids=Object.fromEntries(ss.map((s,i)=>[s,feet[i]])),toe=Object.fromEntries(ss.map(s=>[s,nodes.findIndex(n=>n.parent===ids[s]&&/toe/i.test(n.name))]));if(ss.some(s=>toe[s]<0))return null;
 const samples=footSkinSamples(asset,ids,shoe),neutral=evaluatePoseWorldMatrices(asset.nodes,{rootPosition:[0,0,0],rootYaw:0,footContacts:{L:{planted:true,x:-.062,y:0,z:0},R:{planted:true,x:.062,y:0,z:0}},activityPose:{seated:0},locomotion:'ground'}),p=i=>[neutral[i][12],neutral[i][13],neutral[i][14]],profiles={};
 for(const s of ss){profiles[s]=makeProfile(samples[s].map(t=>skinSoleWitness(t,neutral)),p(ids[s]),p(toe[s]));if(!profiles[s])return null;}
 const binding={calibration:cal,profiles};rockerCache.set(asset,{makeProfile,binding});return binding;
}
