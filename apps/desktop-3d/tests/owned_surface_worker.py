"""Private instrumentation: no network, no installed service, no WebView-chosen command."""
from contextlib import contextmanager
import hashlib, json, msvcrt, os, subprocess, threading

# The two tested GLBs have identical bind topology but different facial morph
# buffers. Never pair a worker for one model with the other's surface data.
PREVIEW_MODEL='preview-989c260'
PROFILES={
    'original-q': ('kernel','.local/models/chibi_milestones/r18_flow/aqua_chibi_r18_flow.glb',26423708,
                   '6ddbb2e5f98ac204228ff98774fa953ba1e83e05f48e0fad718ea53faf98c10f',28540148,
                   '20406cb844c6cfddc0476c52930a7f2584fdbc6d320e0d1ad73882844ba1260d'),
    PREVIEW_MODEL: ('preview-kernel','.local/reviews/chibi-expression-basis/chibi-r18.glb',26423700,
                   '6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4',22102244,
                   '0ea81fd8b092c8aa9e16ce76ee506bd99492b06ebe30e5c7376e89ff27706fcb'),
}
PROTOCOL={'protocol':1,'matrixCount':329,'morphPrimitiveCount':33,'weightCount':4653,'payloadBytes':58756}


def digest(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def registered_pair(root,profile):
    root=root.resolve(strict=True)
    key,asset,source_size,source_sha,cert_size,cert_sha=PROFILES[profile]
    base=root/'.local/reviews/runtime/ledge-support'/key
    source=root/asset
    cert=base/'morph-mesh.bin'
    command=base/'certificate-morph-pipe.exe'
    binding=base/'surface-binding.json'
    for p in (base,source,cert,command,binding):
        if p.resolve(strict=True)!=p:
            raise RuntimeError('Private Q fixture must not resolve outside its registered paths.')
    bind=json.loads(binding.read_text(encoding='utf8'))
    manifest=bind.get('manifest',{})
    build=bind.get('workerBuild',{})
    for p,length,sha in ((source,source_size,source_sha),(cert,cert_size,cert_sha)):
        if p.stat().st_size!=length or digest(p)!=sha:
            raise RuntimeError('Q source and certificate do not match the selected profile.')
    if not (bind.get('verified') is True and bind.get('assetProfile')==profile
            and bind.get('rebuiltCert',{}).get('byteIdentical') is True
            and bind.get('rebuiltCert',{}).get('sha256')==cert_sha
            and bind.get('source',{}).get('sha256')==source_sha and bind.get('source',{}).get('byteLength')==source_size
            and bind.get('cert',{}).get('sha256')==cert_sha and bind.get('cert',{}).get('byteLength')==cert_size
            and manifest.get('assetProfile')==profile and all(manifest.get(k)==v for k,v in PROTOCOL.items())
            and build.get('assetProfile')==profile and build.get('executableSha256')==digest(command)):
        raise RuntimeError('Rebuild this selected private Q worker and its matching manifest with prepare.py.')
    return base,bind,command


@contextmanager
def own_surface_worker(root, enabled, preview_model=False, require_sweep=False):
    if preview_model and not enabled:
        raise RuntimeError('Repaired preview requires the private surface worker.')
    if not enabled:
        yield None
        return
    profile=PREVIEW_MODEL if preview_model else 'original-q'
    base,bind,command=registered_pair(root,profile)
    proc=subprocess.Popen([str(command),str(base),'--stdin','1'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                          close_fds=True,bufsize=0,creationflags=subprocess.CREATE_NO_WINDOW)
    envkeys=('AQUA_VERIFY_SURFACE_INPUT','AQUA_VERIFY_SURFACE_OUTPUT','AQUA_VERIFY_SURFACE_SOURCE_SHA')
    handles=[]
    try:
        replies=[]
        def initial():
            try:replies.append(proc.stdout.readline(2048))
            except OSError:pass
        th=threading.Thread(target=initial,daemon=True);th.start();th.join(8)
        if th.is_alive() or not replies or len(replies[0])>=2048:raise RuntimeError('No timely native surface init.')
        ready=json.loads(replies[0])
        if not (ready.get('ready') is True and ready.get('assetEpoch')==1 and ready.get('assetProfile')==profile
                and ready.get('certificateSha256')==bind['cert']['sha256']
                and ready.get('certificateBytes')==bind['cert']['byteLength'] and all(ready.get(k)==v for k,v in PROTOCOL.items())):
            raise RuntimeError('Unexpected surface worker, protocol or certificate profile.')
        if require_sweep and not (ready.get('sweptMagic')=='AQFS' and ready.get('sweptProtocol')==1 and ready.get('sweptPacketBytes')==117548):
            raise RuntimeError('Rebuild this private worker with the two-frame surface sweep before open-window egress.')
        handles=[msvcrt.get_osfhandle(proc.stdout.fileno()),msvcrt.get_osfhandle(proc.stdin.fileno())]
        for k,h in zip(envkeys,handles):os.set_handle_inheritable(h,True);os.environ[k]=str(h)
        os.environ[envkeys[2]]=bind['source']['sha256']
        yield None
    finally:
        for k in envkeys:os.environ.pop(k,None)
        for h in handles:os.set_handle_inheritable(h,False)
        proc.stdin.close()
        try:proc.wait(timeout=1.5)
        except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=2)
        proc.stdout.close()
