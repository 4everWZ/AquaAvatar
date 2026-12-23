"""Private instrumentation: no network, no installed service, no WebView-chosen command."""
from contextlib import contextmanager
import hashlib, json, msvcrt, os, subprocess, threading

@contextmanager
def own_surface_worker(root, enabled):
    if not enabled:
        yield None
        return
    base=(root/'.local/reviews/runtime/ledge-support/kernel').resolve()
    source=(root/'.local/models/chibi_milestones/r18_flow/aqua_chibi_r18_flow.glb').resolve(strict=True)
    bind=json.loads((base/'surface-binding.json').read_text(encoding='utf8'))
    def digest(p):
        with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
    if bind.get('verified') is not True or not bind['rebuiltCert'].get('byteIdentical') or digest(source)!=bind['source']['sha256'] or digest(base/'morph-mesh.bin')!=bind['cert']['sha256']:
        raise RuntimeError('The tested collision certificate does not describe this original Q asset.')
    command=(base/'certificate-morph-pipe.exe').resolve(strict=True)
    if command.parent!=base:raise RuntimeError('Surface worker must be the local review build.')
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
        if not ready.get('ready') or ready.get('protocol')!=1 or ready.get('matrixCount')!=329 or ready.get('payloadBytes')!=58756 or ready.get('assetEpoch')!=1:
            raise RuntimeError('Unexpected surface worker protocol or original rig.')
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
