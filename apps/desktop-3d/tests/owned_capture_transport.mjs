import fs from 'node:fs/promises';
import path from 'node:path';

// Explicit private capture transport; no browser launch or runtime instrumentation.
export class CaptureFailure extends Error {}
const need=(ok,message)=>{if(!ok)throw new CaptureFailure(message);};

// Timers hold the observer alive until each outstanding command resolves *or rejects*.
// In particular a closed socket cannot leave a top-level await pending (Node exit 13).
export function boundedCdp(ws,onEvent=()=>{},{timeoutMs=4000}={}){
  let id=0,closed=false;const pending=new Map();
  const fail=(p,error)=>{clearTimeout(p.timer);pending.delete(p.id);p.reject(error)};
  const disconnect=why=>{closed=true;for(const p of pending.values())fail(p,new CaptureFailure(why));};
  ws.addEventListener('close',()=>disconnect('Owned CDP closed'));
  ws.addEventListener('error',()=>disconnect('Owned CDP socket error'));
  ws.addEventListener('message',({data})=>{
    let e;try{e=JSON.parse(data)}catch{disconnect('Owned CDP invalid JSON');return;}
    if(!e.id){try{onEvent(e)}catch{disconnect('Owned CDP event handler failed')}return;}
    const p=pending.get(e.id);if(!p)return;
    clearTimeout(p.timer);pending.delete(e.id);
    if(e.error)p.reject(new CaptureFailure('Owned CDP '+p.method+': '+e.error.message));else p.resolve(e.result);
  });
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    if(closed||ws.readyState!==1){reject(new CaptureFailure('Owned CDP unavailable: '+method));return;}
    const p={id:++id,method,resolve,reject};
    p.timer=setTimeout(()=>fail(p,new CaptureFailure('Owned CDP deadline: '+method)),timeoutMs);
    pending.set(p.id,p);
    try{ws.send(JSON.stringify({id:p.id,method,params}))}catch(e){fail(p,new CaptureFailure('Owned CDP send: '+e.message));}
  });
  return {call,closed:()=>closed,close:()=>{disconnect('Owned CDP observer stopped');ws.close();}};
}

export async function writeExclusive(file,data){
  const f=await fs.open(file,'wx');try{await f.writeFile(data);await f.sync()}finally{await f.close()}
}
// The caller defines its record schema and writes serially. Records are committed
// only when append resolves; a consumer must ignore an incomplete trailing line.
export async function createJournal(dir,run,{schema='owned-capture-v1'}={}){
  need(typeof schema==='string'&&schema.length>0,'Missing journal schema');
  const f=await fs.open(path.join(dir,'capture.jsonl'),'wx');let sequence=0,busy=false,failed=false;
  const append=async records=>{
    need(!busy&&!failed,'Journal append requires a healthy serial writer');
    need(records.length>0,'Empty journal batch');
    const text=records.map((r,i)=>{const row=JSON.stringify({...r,schema,sequence:sequence+i+1});need(Buffer.byteLength(row)<=128*1024,'Oversized journal record');return row+'\n'}).join('');
    busy=true;
    try{await f.writeFile(text);await f.sync();sequence+=records.length;}
    catch(error){failed=true;throw error;}finally{busy=false;}
  };
  try{await append([{kind:'run',...run}]);}catch(error){await f.close();throw error;}
  return {append,close:()=>f.close()};
}
