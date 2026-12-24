"""Same actual original-Q visible native paint/control pixels. No fabricated or resized raster."""
import argparse,io,json
from pathlib import Path
import numpy as np
from PIL import Image
from rear_hair_review import picture_bytes,packet_bytes,receipt,need

def paint_native_report(report):
    n=report['rearHair']['native'];receipt(n['owner'],'chibi','painted')
    rows=n['panels'];need([r['kind']for r in rows]==['front','back'],'Missing native panels')
    result={}
    for row in rows:
        p=np.array(Image.open(io.BytesIO(picture_bytes(row['picture']))).convert('RGBA'))
        q=np.array(Image.open(io.BytesIO(picture_bytes(row['sameDrawClassic']['picture']))).convert('RGBA'))
        need(p.shape==q.shape and row['vp']==row['sameDrawClassic']['vp'],'Same pose/camera/size not established')
        need(row['picks']==row['sameDrawClassic']['picks'] and row['sameDrawClassic']['sameOriginalSurface'] is True,'Actual picking/geometry changed')
        d=np.abs(p.astype(np.int16)-q.astype(np.int16)); h,w,_=p.shape
        foreground=p[:,:,3]>12; rgb=d[:,:,:3].max(axis=2); changed=(rgb>8)&foreground
        y,x=np.where(changed); below=changed.copy();below[:int(h*.58)]=False
        pixels=int(changed.sum());outside=int(below.sum())
        result[row['kind']]={'physicalCanvas':[w,h],'opaqueVisiblePixels':int(foreground.sum()),'rgbDeltaGt8':pixels,'alphaDeltaGt3':int((d[:,:,3]>3).sum()),'changedBelowUpper58pct':outside,'boxXYXY':[int(x.min()),int(y.min()),int(x.max()+1),int(y.max()+1)] if pixels else None,
            'alphaPreserved':not np.any(d[:,:,3]>3),'localVisibleChange':pixels>=max(40,round(w*h*.00065)) if row['kind']=='back' else None}
    return result
if __name__=='__main__':
    a=argparse.ArgumentParser(description=__doc__);a.add_argument('--painted-report',type=Path,required=True);a.add_argument('--classic-report',type=Path);a.add_argument('--output',type=Path,required=True);a=a.parse_args()
    p=json.loads(a.painted_report.read_text(encoding='utf-8-sig'));rows=paint_native_report(p)
    summary={'scope':'Actual same original native engine/pose/camera canvas, paint uniform on vs off; not a proof of temporal antialiasing or overall figure beauty','panels':rows}
    summary['gate']=all(r['alphaPreserved'] and r['changedBelowUpper58pct']<=max(3,round(r['rgbDeltaGt8']*.015)) for r in rows.values()) and rows['back']['localVisibleChange']
    if a.classic_report:
        c=json.loads(a.classic_report.read_text(encoding='utf-8-sig'));n=c['rearHair']['native'];receipt(n['owner'],'chibi','classic');packet_bytes(n['packet']);packet_bytes(p['rearHair']['native']['packet'])
        summary['classicActualProcess']={'originalSource':True,'paintAbsent':True,'physicalCanvas':[[r['picture']['width'],r['picture']['height']] for r in n['panels']],'note':'Separate real route may differ in pose/time; visual control retained, no pixel equality claimed.'}
    with a.output.open('x',encoding='utf-8')as f:json.dump(summary,f,indent=2)
    print(json.dumps(summary,ensure_ascii=False))
    if not summary['gate']:raise SystemExit('Native localized repaint evidence not established; inspect the unscaled panels.')
