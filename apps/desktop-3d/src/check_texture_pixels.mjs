// Private native WebView2 color/alpha check. One actual packaged model and one GL context at a time.
import {createBrowserGlRenderer,parseGlbBrowser} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';
const angles=[0,45,135,180],width=960,height=780;
function require(v,why){if(!v)throw Error(why);}
async function bounded(p,ms){let id;try{return await Promise.race([p,new Promise((_,reject)=>{id=setTimeout(()=>reject(Error('texture decoding timed out')),ms);})]);}finally{clearTimeout(id);}}
function stats(bytes){let opaque=0,partial=0,nonzero=0;let xMin=width,xMax=-1,yMin=height,yMax=-1;const colors=new Set();for(let k=0;k<bytes.length;k+=4){const a=bytes[k+3];if(!a)continue;nonzero++;if(a===255)opaque++;else partial++;const i=k/4,x=i%width,y=Math.floor(i/width);xMin=Math.min(xMin,x);xMax=Math.max(xMax,x);yMin=Math.min(yMin,y);yMax=Math.max(yMax,y);colors.add((bytes[k]>>4)*256+(bytes[k+1]>>4)*16+(bytes[k+2]>>4));}return {nonzero,opaque,partial,colorBins:colors.size,bounds:[xMin,yMin,xMax,yMax]};}
function compare(a,b){let changed=0,alphaChanged=0,maxDelta=0,sum=0;for(let k=0;k<a.length;k+=4){let local=0;for(let j=0;j<4;j++){const d=Math.abs(a[k+j]-b[k+j]);sum+=d;local=Math.max(local,d);}if(local)changed++;if(a[k+3]!==b[k+3])alphaChanged++;maxDelta=Math.max(maxDelta,local);}return {changed,alphaChanged,maxDelta,meanAbsoluteDelta:sum/a.length};}
export async function checkTexturePixels(invoke){const forms=[];let passed=true;
 for(const form of ['chibi','mature']){
  const modelEpoch=await invoke('avatar_begin_load',{form}),raw=await invoke('avatar_asset',{form,modelEpoch}),asset=parseGlbBrowser(raw);
  const byteLength=raw.byteLength??raw.length;const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw instanceof ArrayBuffer?raw:new Uint8Array(raw))),v=>v.toString(16).padStart(2,"0")).join("");
  const neutral=createMotionEngine({restYaw:0});const pose=structuredClone(neutral.getState().frame);
  const reference=[],pairs=[],uploads={},adapters={};let coverage={partial:0,opaque:0};
  for(const policy of ['all','sampled']){
   const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
   const view=createBrowserGlRenderer(canvas,{desktopFramingScale:form==='mature'?1.12:1,texturePolicy:policy});const gl=canvas.getContext('webgl2');
   try{
    view.setAsset(asset);await bounded(view.whenTexturesReady(),60000);const u=view.textureUploadInfo();uploads[policy]=u;
    require(u.policy===policy&&u.completedUploads===u.uniqueUploads&&u.failedUploads===0,'incomplete actual uploads '+JSON.stringify(u));
    adapters[policy]=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL??gl.RENDERER);
    require(gl.getError()===gl.NO_ERROR,'actual texture upload WebGL error');
    for(const angle of angles){require(view.render(pose,angle*Math.PI/180)===true,'actual model draw failed');const bytes=new Uint8Array(width*height*4);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);require(gl.getError()===gl.NO_ERROR,'actual rgba readPixels failed');const s=stats(bytes);require(s.nonzero>width*height*.01&&s.nonzero<width*height*.95&&s.colorBins>=32&&s.bounds[3]-s.bounds[1]>height*.35,'insufficient real figure/color coverage '+JSON.stringify(s));
     if(policy==='all'){reference.push({angle,bytes,stats:s});coverage.partial+=s.partial;coverage.opaque+=s.opaque;}else{const ref=reference.find(r=>r.angle===angle),diff=compare(ref.bytes,bytes);pairs.push({angle,all:ref.stats,sampled:s,diff});if(diff.changed!==0)passed=false;}
    }
   }finally{view.dispose();gl.getExtension('WEBGL_lose_context')?.loseContext();canvas.width=0;canvas.height=0;}
  }
  const known=form==='chibi'?{sha:'6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4',slots:116,sampled:58}:{sha:'95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe',slots:48,sampled:24};
  const exactCounts=sha===known.sha&&['all','sampled'].every(policy=>{const u=uploads[policy],expected=policy==='all'?known.slots:known.sampled;return u.textureSlots===known.slots&&u.sampledSlots===known.sampled&&u.selectedSlots===expected&&u.uniqueUploads===expected;});
  if(adapters.all!==adapters.sampled||coverage.partial===0||coverage.opaque===0||!exactCounts)passed=false;
  forms.push({form,byteLength,sha,exactCounts,adapters,uploads,coverage,pairs});reference.length=0;
 }
 return {passed,scope:'actual private WebView2 offscreen packaged GLB same-pose/angle four RGBA comparisons per form; independent of runtime resources',raster:[width,height],forms,physicalInput:false,screenCapture:false};
}
