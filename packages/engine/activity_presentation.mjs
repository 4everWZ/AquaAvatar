import {PluginRegistry} from './plugin_hub.mjs';
import {ACTIVITY_SURFACES,EMPTY_ACTIVITY,activityContext,safeActivity,admitActivityPlan} from '../contracts/activity_presentation.mjs';

const association=Object.freeze({idle:'desktop_upright',walk:'desktop_upright',sit:'desktop_ground_rest',nap:'desktop_ground_rest',
  read:'desktop_hand_activity',eat:'desktop_hand_activity'});
function strategy(id,name,activities,choose){
  return Object.freeze({meta:{id,name,domain:'activity',version:'1.0',capabilities:activities.map(x=>'present:'+x)},choose});
}
const defaults=Object.freeze([
  strategy('desktop_upright','Standing and route presentation',['idle','walk'],c=>({support:'feet',motor:c.activity==='walk'?'walk':'idle',object:null})),
  strategy('desktop_ground_rest','Ground rest',['sit','nap'],c=>({support:c.floor?'floor':'feet',motor:'idle',object:null})),
  strategy('desktop_hand_activity','Book and snack in hand',['read','eat'],c=>({support:'feet',motor:c.activity,object:c.activity==='read'?'book':'snack'})),
]);

/** The supplied process Hub owns this domain. There is no alternate life store.
 * Calls happen on a life/ownership transition, never for every joint or draw.
 * Consumers receive the immutable decision; the returned receipt is visual only.
 */
export function installDesktopActivityPresentation(hub){
  if(hub.getRegistry('activity'))throw Error('activity registry already installed');
  const registry=new PluginRegistry('activity',{trackGrants:true});
  for(const plugin of defaults)registry.register(plugin);
  hub.registerRegistry('activity',registry);
  const selected={...association};
  let latest=null,key=null,plan=EMPTY_ACTIVITY,closed=EMPTY_ACTIVITY,receipt=null,live=null;
  const actual=()=>live&&!live.signal.aborted?plan:closed;
  function reset(){latest=null;key=null;plan=closed=EMPTY_ACTIVITY;receipt=null;live=null;}
  function select(activity,id){
    const metadata=registry.getMeta(id);
    if(!ACTIVITY_SURFACES.includes(activity)||!metadata?.capabilities.includes('present:'+activity))return false;
    if(selected[activity]!==id){selected[activity]=id;if(latest?.activity===activity){key=null;plan=closed;receipt=null;live=null;}}
    return true;
  }
  function accept(life,host){
    const ctx=activityContext(life,host);
    if(!ctx||(latest&&(ctx.modelEpoch<latest.modelEpoch||ctx.modelEpoch===latest.modelEpoch&&ctx.revision<latest.revision)))return null;
    const id=selected[ctx.activity],g=registry.generation(id);
    const enabled=hub.getRegistry('activity')===registry&&registry.isEnabled(id);
    const next=[ctx.modelEpoch,ctx.revision,ctx.activity,ctx.book,ctx.readingPhase,ctx.blocked,ctx.route,ctx.toy,ctx.floor,id,g,enabled].join('|');
    if(next===key)return actual();
    key=next;latest=ctx;receipt=null;live=null;
    closed=safeActivity(ctx,ctx.blocked?'blocked':ctx.route?'route_owned':ctx.toy?'toy_owned':'unavailable');plan=closed;
    if(!enabled||ctx.blocked||ctx.route||ctx.toy)return plan;
    const p=registry.get(id),meta=registry.getMeta(id);
    if(!p||!meta?.capabilities.includes('present:'+ctx.activity))return plan;
    live=registry.liveGrant(id);
    const chosen=registry.runIsolated(id,()=>{
      const result=admitActivityPlan(ctx,p.choose(ctx),id,g);
      if(!result)throw TypeError('activity strategy returned an incompatible presentation');
      return result;
    });
    if(chosen.ok)plan=chosen.result;
    return actual();
  }
  function observeDraw(expected,shown,{floorHeld=false,rendered=false}={}){
    if(rendered!==true||!expected||expected!==actual()||shown?.plan!==expected||!latest||expected.status!=='selected')return false;
    const object=shown?.object??null;
    if(object!==null&&object!==expected.object)return false;
    const heldFloor=floorHeld===true&&expected.support==='floor';
    if(!receipt||receipt.plan!==expected||receipt.object!==object||receipt.floorHeld!==heldFloor)
      receipt=Object.freeze({plan:expected,revision:expected.revision,modelEpoch:expected.modelEpoch,object,floorHeld:heldFloor});
    return true;
  }
  return {select,accept,current:actual,reset,observeDraw,receipt:()=>receipt?.plan===actual()?receipt:null};
}
