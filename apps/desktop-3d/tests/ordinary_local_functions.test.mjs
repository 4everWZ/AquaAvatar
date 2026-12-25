import test from 'node:test';
import assert from 'node:assert/strict';
import {ownBubble,mediaAvailability} from './ordinary_local_functions.mjs';
const page=(id,url,port=9931)=>({type:'page',id,url,webSocketDebuggerUrl:'ws://127.0.0.1:'+port+'/devtools/page/'+id});
const good=page('bubble1','http://tauri.localhost/apps/desktop-3d/src/bubble.html?mode=compact&tab=chat');
test('observer admits only its distinct ordinary conversation page on the private CDP port',()=>{
 const main=page('main','http://tauri.localhost/index.html'),external=page('other','https://external.invalid/apps/desktop-3d/src/bubble.html');
 const wrong=page('wrong','http://tauri.localhost/apps/desktop-3d/src/bubble.html',9923);
 assert.equal(ownBubble([main,external,wrong,good],'main',9931),good);
 assert.equal(ownBubble([good],'bubble1',9931),null);
 assert.equal(ownBubble([main,external,wrong],'main',9931),null);
 assert.throws(()=>ownBubble([good,page('another','http://tauri.localhost/apps/desktop-3d/src/bubble.html')],'main',9931),/Ambiguous/);
});
test('unavailable media fails closed if backend unexpectedly connects or ordinary affordance disagrees',()=>{
 const s={connection:'local',image_input:false,voice_clip:false,mandarin_asr:false,recordingAllowed:false};
 const v={imageAria:'true',voiceAria:'true',imagePreviewHidden:true,voiceSendHidden:true,asrHidden:true,recordHidden:true};
 assert.equal(mediaAvailability(s,v).recording,'not-opened');
 assert.equal(mediaAvailability({...s,recordingAllowed:true},{...v,recordHidden:false}).recording,'available-not-exercised');
 assert.throws(()=>mediaAvailability({...s,connection:'ready'},v),/external model/);
 assert.throws(()=>mediaAvailability({...s,image_input:true},v));
 assert.throws(()=>mediaAvailability(s,{...v,voiceAria:'false'}));
 assert.throws(()=>mediaAvailability(s,{...v,recordHidden:false}));
});
