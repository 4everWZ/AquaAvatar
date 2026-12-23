"""Own-process Windows Job accounting only. Import from isolated native fixture.
Create host suspended, assign to this job before ResumeThread. No global process enumeration.
Metrics: aggregate CPU time from job (including exited children), per-member private commit, WS and optionally private WS.
"""
import ctypes as C
from ctypes import wintypes as W
import time, statistics
K=C.WinDLL('kernel32',use_last_error=True);H=W.HANDLE;D=W.DWORD;SZ=C.c_size_t;LL=C.c_longlong

def fn(name,result,*args):
    f=getattr(K,name);f.restype=result;f.argtypes=args;return f
create_job=fn('CreateJobObjectW',H,C.c_void_p,W.LPCWSTR)
set_job=fn('SetInformationJobObject',W.BOOL,H,C.c_int,C.c_void_p,D)
query_job=fn('QueryInformationJobObject',W.BOOL,H,C.c_int,C.c_void_p,D,C.POINTER(D))
assign=fn('AssignProcessToJobObject',W.BOOL,H,H)
resume=fn('ResumeThread',D,H)
terminate_job=fn('TerminateJobObject',W.BOOL,H,W.UINT)
close=fn('CloseHandle',W.BOOL,H)
open_process=fn('OpenProcess',H,D,W.BOOL,D)
in_job=fn('IsProcessInJob',W.BOOL,H,H,C.POINTER(W.BOOL))
meminfo=fn('K32GetProcessMemoryInfo',W.BOOL,H,C.c_void_p,D)
class Accounting(C.Structure):
    _fields_=[(n,LL) for n in ('TotalUserTime','TotalKernelTime','ThisPeriodTotalUserTime','ThisPeriodTotalKernelTime')]+[(n,D) for n in ('TotalPageFaultCount','TotalProcesses','ActiveProcesses','TotalTerminatedProcesses')]
class BasicLimit(C.Structure):
    _fields_=[('PerProcessUserTimeLimit',LL),('PerJobUserTimeLimit',LL),('LimitFlags',D),('MinimumWorkingSetSize',SZ),('MaximumWorkingSetSize',SZ),('ActiveProcessLimit',D),('Affinity',SZ),('PriorityClass',D),('SchedulingClass',D)]
class IoCounters(C.Structure):
    _fields_=[(k,C.c_ulonglong) for k in ('ReadOperationCount','WriteOperationCount','OtherOperationCount','ReadTransferCount','WriteTransferCount','OtherTransferCount')]
class ExtendedLimit(C.Structure):
    _fields_=[('BasicLimitInformation',BasicLimit),('IoInfo',IoCounters),('ProcessMemoryLimit',SZ),('JobMemoryLimit',SZ),('PeakProcessMemoryUsed',SZ),('PeakJobMemoryUsed',SZ)]
class Memory(C.Structure):
    _fields_=[('cb',D),('PageFaultCount',D)]+[(k,SZ) for k in ('PeakWorkingSetSize','WorkingSetSize','QuotaPeakPagedPoolUsage','QuotaPagedPoolUsage','QuotaPeakNonPagedPoolUsage','QuotaNonPagedPoolUsage','PagefileUsage','PeakPagefileUsage','PrivateUsage')]
class Memory2(Memory):
    _fields_=[('PrivateWorkingSetSize',SZ),('SharedCommitUsage',C.c_ulonglong)]
def read_member_memory(handle):
    # Older Windows can refuse EX2 or fill only its legacy prefix. Keep unknown residency distinct from zero.
    m=Memory2();m.cb=C.sizeof(m);m.PrivateWorkingSetSize=SZ(-1).value
    if meminfo(handle,C.byref(m),m.cb):
        working=int(m.WorkingSetSize);resident=int(m.PrivateWorkingSetSize)
        measured=0<resident<=working or resident==working==0
        return int(m.PrivateUsage),working,resident if measured else None
    legacy=Memory();legacy.cb=C.sizeof(legacy)
    if meminfo(handle,C.byref(legacy),legacy.cb):return int(legacy.PrivateUsage),int(legacy.WorkingSetSize),None
    return None
def chk(ok):
    if not ok:raise C.WinError(C.get_last_error())
    return ok
class ResourceJob:
    def __init__(self):
        self.job=chk(create_job(None,None));limits=ExtendedLimit();limits.BasicLimitInformation.LimitFlags=0x2000 # KILL_ON_JOB_CLOSE, no breakaway
        try:chk(set_job(self.job,9,C.byref(limits),C.sizeof(limits)))
        except BaseException:close(self.job);self.job=None;raise
    def __enter__(self):return self
    def __exit__(self,*_):
        if self.job:terminate_job(self.job,1);close(self.job);self.job=None
    def adopt_suspended(self,process,thread):
        chk(assign(self.job,process))
        if resume(thread)==0xffffffff:raise C.WinError(C.get_last_error())
    def members(self):
        size=64
        while size<=4096:
            class List(C.Structure):_fields_=[('assigned',D),('count',D),('ids',SZ*size)]
            q=List();ret=D()
            if query_job(self.job,3,C.byref(q),C.sizeof(q),C.byref(ret)):
                return tuple(int(q.ids[i]) for i in range(q.count))
            if C.get_last_error()!=234:raise C.WinError(C.get_last_error())
            size*=2
        raise RuntimeError('unexpected process count in private job')
    def snapshot(self):
        now=time.monotonic();a=Accounting();chk(query_job(self.job,1,C.byref(a),C.sizeof(a),None))
        members=self.members();private,ws,missing=0,0,[];rows=[]
        for pid in members:
            p=open_process(0x1010,False,pid)
            if not p:missing.append(pid);continue
            try:
                belongs=W.BOOL()
                if not in_job(p,self.job,C.byref(belongs)) or not belongs.value:missing.append(pid);continue
                usage=read_member_memory(p)
                if usage is None:missing.append(pid);continue
                commit,working,private_resident=usage;private+=commit;ws+=working
                rows.append({'pid':pid,'privateCommitBytes':commit,'workingSetBytes':working,'privateWorkingSetBytes':private_resident})
            finally:close(p)
        after=time.monotonic();stable=set(self.members())==set(members) and not missing
        private_ws=sum(r['privateWorkingSetBytes'] for r in rows) if stable and rows and all(r['privateWorkingSetBytes'] is not None for r in rows) else None
        return {'monotonic':now,'readDurationMs':1000*(after-now),'userSeconds':a.TotalUserTime/1e7,'kernelSeconds':a.TotalKernelTime/1e7,'activeProcesses':a.ActiveProcesses,'totalProcesses':a.TotalProcesses,'terminatedProcesses':a.TotalTerminatedProcesses,'privateCommitBytes':private if stable else None,'sumMemberWorkingSetBytes':ws if stable else None,'sumPrivateWorkingSetBytes':private_ws,'memberRows':rows,'incompleteMemorySample':not stable,'members':list(members),'missing':missing}

def summarize_window(samples):
    if len(samples)<20:raise ValueError('too few real samples')
    a,b=samples[0],samples[-1];wall=b['monotonic']-a['monotonic'];cpu=b['userSeconds']+b['kernelSeconds']-a['userSeconds']-a['kernelSeconds']
    if wall<29.5 or cpu<0:raise ValueError('invalid stable 30-second window')
    good=[s for s in samples if not s['incompleteMemorySample']]
    if len(good)<.9*len(samples):raise ValueError('memory samples do not cover observed job members')
    complete_resident=[s for s in good if s.get('sumPrivateWorkingSetBytes') is not None]
    def dist(k,selection=good):
        v=[s[k] for s in selection];return {'min':min(v),'median':statistics.median(v),'max':max(v)}
    return {'wallSeconds':wall,'cpuSeconds':cpu,'cpuOneLogicalCorePercent':100*cpu/wall,'privateCommitBytes':dist('privateCommitBytes'),'sumMemberWorkingSetBytes':dist('sumMemberWorkingSetBytes'),'sumPrivateWorkingSetBytes':dist('sumPrivateWorkingSetBytes',complete_resident) if len(complete_resident)>=.9*len(samples) else None,'completePrivateWorkingSetSamples':len(complete_resident),'completeMemorySamples':len(good),'totalSamples':len(samples),'activeProcesses':[min(s['activeProcesses'] for s in samples),max(s['activeProcesses'] for s in samples)],'totalProcessesDelta':b['totalProcesses']-a['totalProcesses'],'terminatedProcessesDelta':b['terminatedProcesses']-a['terminatedProcesses']}
