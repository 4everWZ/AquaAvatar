// Parse one pair of independent readings. The caller supplies the same trial
// clock used for audio; no device access or machine identifiers are needed.
export function procSample({ runId, sessionId, ms }, meminfo, vmstat) {
  function counter(text, pattern) {
    const match = text.match(pattern);
    if (!match) throw new Error('设备采样缺少必要字段');
    return Number(match[1]);
  }
  return {
    runId, sessionId, ms, source: 'nano',
    availableKiB: counter(meminfo, /^MemAvailable:[ \t]+(\d+)[ \t]+kB$/m),
    swapIn: counter(vmstat, /^pswpin[ \t]+(\d+)$/m),
    swapOut: counter(vmstat, /^pswpout[ \t]+(\d+)$/m),
    oomKill: counter(vmstat, /^oom_kill[ \t]+(\d+)$/m),
  };
}
