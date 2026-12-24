"""Extract and compare actual original-M native skin-only vs same-pose original; no GPU or capture."""
import argparse,base64,io,json,struct
from pathlib import Path
from PIL import Image
import numpy as np
def need(v,m):
    if not v:raise RuntimeError(m)
def read_image(v):
    b=base64.b64decode(v['data'],validate=True);need(v['encoding']=='png/base64' and b[:8]==b'\x89PNG\r\n\x1a\n' and len(b)<=350000,'invalid actual PNG')
    im=Image.open(io.BytesIO(b));need(im.mode=='RGBA' and im.size==(v['width'],v['height']),'native RGBA dimensions');im.load();return b,im
def review(report,out):
    n=report.get('matureSkin')or{};effect=n.get('effect')or{}
    need(report.get('figureFinish')=='skin-only' and report['cfg']['form']=='mature' and effect.get('floorProgram') is False and sorted(effect.get('skinMaterialNames',[]))==['Aqua mature | skin below knee','Material_skin_unified'],'wrong isolated actual M skin-only')
    panels=n.get('panels')or[];need([x['label']for x in panels]==['settled-0','settled-45','settled-135','settled-180','walk-45','walk-135'],'missing actual pose/angle controls')
    out.mkdir(exist_ok=True)
    # anonymous column positions alternate; inspect at physical native dimensions, no rescale/crop.
    key={};metrics={}
    for i,p in enumerate(panels):
        need(p.get('sameOriginalSurface') is True and p['picks']==p['classicPicks'] and p['sourceDraw']<p['controlDraw'],'actual surface or picking not matched')
        if p['source']=='recorded-walk':need(any(x['sourceDraw']==p['routeDraw'] and x['phase']=='moving' and x['locomotion']=='ground' for x in report['frames']),'No actual route witness for walk pose')
        pb,paint=read_image(p['paint']);qb,classic=read_image(p['classic']);need(paint.size==classic.size,'canvas mismatch')
        for label,data in [('painted',pb),('original',qb)]:
            with (out/f"{p['label']}-{label}.png").open('xb')as f:f.write(data)
        a=np.asarray(paint).astype(np.int16);b=np.asarray(classic).astype(np.int16);d=np.abs(a-b);sameAlpha=int((d[:,:,3]>0).sum())==0
        changed=(a[:,:,3]>=250)&(b[:,:,3]>=250)&(d[:,:,:3].max(2)>8)
        metrics[p['label']]={'dimensions':list(paint.size),'sameAlpha':sameAlpha,'changedOpaqueRGBMaxGt8':int(changed.sum()),'alphaMismatch':int((d[:,:,3]>0).sum()),'maxRGB':int(d[:,:,:3].max()),'physicalSurface':True}
        need(sameAlpha,'skin-only changed alpha')
        pair=[paint,classic] if i%2==0 else [classic,paint];key[p['label']]=['skin-only','original'] if i%2==0 else ['original','skin-only']
        for background,c in [('light',(231,232,237)),('dark',(20,33,57))]:
            w,h=paint.size;im=Image.new('RGB',(w*2+6,h),c)
            for j,img in enumerate(pair):
                comp=Image.new('RGBA',(w,h),c+(255,));comp.alpha_composite(img);im.paste(comp.convert('RGB'),(j*(w+6),0))
            im.save(out/f"{p['label']}-{background}-blind.png")
    need(any(metrics[k]['changedOpaqueRGBMaxGt8']>=max(60,round(metrics[k]['dimensions'][0]*metrics[k]['dimensions'][1]*.0005)) for k in ('settled-0','settled-45','walk-45')),'No visible native-sized skin change')
    data={'panels':metrics,'scope':'Exact actual same pose/camera/physical native RGBA, no added floor shadow. Independent blind opinion still required.'}
    (out/'metrics.json').write_text(json.dumps(data,indent=2),encoding='utf-8')
    (out/'private-blind-key.json').write_text(json.dumps(key,indent=2),encoding='utf-8')
    return data
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('report',type=Path);p.add_argument('output',type=Path);a=p.parse_args();need(not a.output.exists(),'Use new output')
    print(json.dumps(review(json.loads(a.report.read_text(encoding='utf-8-sig')),a.output),ensure_ascii=False))
