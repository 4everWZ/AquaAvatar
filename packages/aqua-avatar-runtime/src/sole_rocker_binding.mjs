// Optional once per model/asset epoch. Authoritative, finite, explicit shoe materials;
// other characters and unknown rigs should keep the established unmodified solver.
import {evaluatePoseWorldMatrices,getGroundNeutralFootCalibration} from './pose_rotations.mjs';
import {footSkinSamples,skinSoleWitness} from './sole_probe.mjs';
const rockerCache=new WeakMap();
export function bindSoleRocker(asset,makeProfile){
 if(!asset?.nodes||typeof makeProfile!=='function')return null;
 const old=rockerCache.get(asset);if(old?.makeProfile===makeProfile)return old.binding;
 const cal=getGroundNeutralFootCalibration(asset.nodes);if(!cal?.legs)return null;
 const ss=['L','R'],rest=evaluatePoseWorldMatrices(asset.nodes,{}),feet=asset.nodes.filter(n=>/^(foot\.[LR]|J_Bip_[LR]_Foot)$/.test(n.name)).sort((a,b)=>rest[a.i][12]-rest[b.i][12]);
 if(feet.length!==2)return null;
 const ids=Object.fromEntries(ss.map((s,i)=>[s,feet[i].i])),toe=Object.fromEntries(ss.map(s=>[s,asset.nodes.findIndex(n=>n.parent===ids[s]&&/toe/i.test(n.name))]));if(ss.some(s=>toe[s]<0))return null;
 const samples=footSkinSamples(asset,ids,m=>/patent shoes|Shoes_01_CLOTH/i.test(m?.name??'')),neutral=evaluatePoseWorldMatrices(asset.nodes,{rootPosition:[0,0,0],rootYaw:0,footContacts:{L:{planted:true,x:-.062,y:0,z:0},R:{planted:true,x:.062,y:0,z:0}},activityPose:{seated:0},locomotion:'ground'}),p=i=>[neutral[i][12],neutral[i][13],neutral[i][14]],profiles={};
 for(const s of ss){profiles[s]=makeProfile(samples[s].map(t=>skinSoleWitness(t,neutral)),p(ids[s]),p(toe[s]));if(!profiles[s])return null;}
 const binding={calibration:cal,profiles};rockerCache.set(asset,{makeProfile,binding});return binding;
}
