"""Use an existing independently prepared ORIGINAL Q worker on a recorded native rear-hair draw.
Does not modify the application, start GUI, grant support or accept a replacement model.
"""
import argparse,hashlib,json,subprocess
from pathlib import Path
from rear_hair_review import Q,need,packet_bytes
CERT_SHA='9fc6ba9934bbed18bc299a2c55c034b435a9a85b153efc49f8d5050037717001'
PROFILE='combined-q-27d450ce'
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--package',required=True,type=Path);ap.add_argument('--walk-report',required=True,type=Path);ap.add_argument('--worker-dir',required=True,type=Path);ap.add_argument('--output',required=True,type=Path);ap.add_argument('--require-clear',action='store_true')
a=ap.parse_args();package=a.package.resolve(strict=True);wd=a.worker_dir.resolve(strict=True);out=a.output.resolve()
need(package.name.lower()=='aqua.exe' and package.parent.name.endswith('-preview'),'Only isolated ordinary package')
q=package.parent/'models/chibi.glb';need(q.is_file() and not q.is_symlink() and q.stat().st_size==24437544 and sha(q)==Q,'Wrong actual original package Q')
bind=json.loads((wd/'surface-binding.json').read_text(encoding='utf-8'));cert=wd/'morph-mesh.bin';worker=wd/'certificate-morph-pipe.exe'
need(bind.get('verified') is True and bind.get('assetProfile')==PROFILE and bind.get('source',{}).get('sha256')==Q and bind.get('cert',{}).get('sha256')==CERT_SHA,'Wrong existing original certificate binding')
need(cert.is_file() and not cert.is_symlink() and cert.stat().st_size==24128404 and sha(cert)==CERT_SHA,'Wrong original certificate bytes')
need(worker.is_file() and not worker.is_symlink() and bind.get('workerBuild',{}).get('selector')==2 and sha(worker)==bind.get('workerBuild',{}).get('executableSha256'),'Worker was not prepared for the exact original profile')
need(not out.exists(),'Refuse to replace old result')
report=json.loads(a.walk_report.read_text(encoding='utf-8-sig'))
w=report['rearHair']['native'];p=w['packet'];raw=packet_bytes(p)
need(w['panels'][-1]['sourceDraw']==p['poseFrameId'] and w['panels'][-1]['meshEpoch']==p['assetEpoch'],'Not one actual back-view draw')
run=subprocess.run([str(worker),str(wd),'--stdin',str(p['assetEpoch'])],input=raw,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=30,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),check=True)
rows=[json.loads(z) for z in run.stdout.splitlines() if z.strip()];need(len(rows)==2,'Not one exact worker request')
ready,reply=rows
need(ready.get('ready') is True and ready.get('assetProfile')==PROFILE and ready.get('certificateSha256')==CERT_SHA and ready.get('matrixCount')==329 and ready.get('morphPrimitiveCount')==33 and ready.get('weightCount')==4653,'Wrong actual original worker')
for k in ('requestId','assetEpoch','poseFrameId','weightFrameId'):need(reply.get(k)==p[k],'Wrong actual worker reply identity')
need(reply.get('demandedMask')==3 and reply.get('suppliedMask')==3 and reply.get('phase') in ('clear','blocked'),'Worker did not evaluate the actual demand')
if a.require_clear:need(reply.get('phase')=='clear' and reply.get('countsExact') is True and reply.get('verifiedInsideVertices')==0 and reply.get('triangleIntersections')==0,'Actual pose not clear')
result={'actualOriginalSourceSha256':Q,'originalCertificateSha256':CERT_SHA,'packetFromActualNativeDraw':True,'ready':ready,'receipt':reply,'scope':'Existing original exact geometry worker on a saved actual draw. Clear/blocked is this pose, not a new online permission or texture proof.'}
with out.open('x',encoding='utf-8') as fd:json.dump(result,fd,indent=2)
print(json.dumps(result,ensure_ascii=False))
