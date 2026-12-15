// Injected by --verify only. Capture the model canvas during the same RAF as
// rendering. Never read the desktop, other windows, or the real pointer.
(() => {
  const canvas = document.querySelector('canvas.model')
  const gl = canvas.getContext('webgl2')
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  const windows = []
  const gpu = []
  const pending = []
  const frames = []
  const shots = []
  const points = [[.5,.18],[-.7,.18],[.5,.18],[1.7,.18],[.5,.18]]
  let since = 0, last = 0, index = 0, query = null
  function send([x,y]) {
    window.dispatchEvent(new CustomEvent('aqua:look', {detail:{x,y}}))
  }
  // Time the two GPU passes in the same frame. Exclude the idle time between refreshes.
  const upload = gl.bufferSubData
  const finish = gl.drawArrays
  gl.bufferSubData = function(...args) {
    if (ext && pending.length < 12 && !query) {
      query = gl.createQuery()
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    }
    return upload.apply(this,args)
  }
  gl.drawArrays = function(...args) {
    finish.apply(this,args)
    const now = performance.now()
    if (query) {
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      pending.push(query)
      query = null
    }
    while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = pending.shift()
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6)
      gl.deleteQuery(q)
    }
    if (!since) {
      send(points[index])
      since = now
    }
    const elapsed = now - since
    if (last && elapsed > 100) frames.push(now-last)
    last = now
    if (elapsed > (index ? 2450 : 300)) {
      // Capture only settled test-pose frames. Slow encoder calls are
      // excluded from the next interval by resetting the sample window.
      shots.push(canvas.toDataURL())
      windows.push(elapsed)
      index++
      since = 0
      if (index === points.length) {
        for (const q of pending) gl.deleteQuery(q)
        delete gl.bufferSubData
        delete gl.drawArrays
        window.toonPreview = {frames,gpu,windows,shots,width:canvas.width,height:canvas.height}
        return
      }
    }
  }
})()
