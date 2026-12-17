// Generate narrow bands from the alpha channel, then dilate for hair and tail motion.
export function silhouette(pixels: Uint8ClampedArray, width: number, height: number, pad = 2, threshold = 6) {
  const rects: number[][] = []
  // Keep the last opaque row (+1, so 0 means unseen) in each column.
  // Move the bottom of the dilation window forward only once per input
  // row. The zero-padding overlay path needs neither storage nor a pass.
  const lastInk = pad > 0 ? new Int32Array(width) : null
  let next = 0
  for (let y = 0; y < height; y++) {
    if (lastInk) {
      const bottom = Math.min(height - 1, y + pad)
      while (next <= bottom) {
        const base = next * width * 4 + 3
        for (let x = 0; x < width; x++) {
          if (pixels[base + x * 4] > threshold) lastInk[x] = next + 1
        }
        next++
      }
    }
    const first = Math.max(0, y - pad)
    let start = -1
    let end = -1
    const flush = () => {
      if (start >= 0) rects.push([Math.max(0, start - pad), y,
        Math.min(width, end + 1 + pad), y + 1])
    }
    for (let x = 0; x < width; x++) {
      if (lastInk ? lastInk[x] <= first : pixels[(y * width + x) * 4 + 3] <= threshold) continue
      if (start < 0 || x - end > 2 * pad + 1) {
        flush()
        start = x
      }
      end = x
    }
    flush()
  }
  return rects
}
export const corners = ['ne', 'nw', 'sw', 'se'] as const
export type Corner = typeof corners[number]
export type Point = { x: number, y: number }
export const base = { width: 320, height: 420 }
export const clampScale = (percent: number) => Math.max(40, Math.min(220, percent))

// Use the original screen coordinates throughout a drag. The native window
// itself moves during a resize, so client coordinates would feed back into it.
export function handleScale(percent: number, dx: number, dy: number, corner: Corner, size = base) {
  const side = corner.endsWith('e') ? 1 : -1
  const vertical = corner.startsWith('n') ? -1 : 1
  const x = size.width / 2
  const y = size.height
  return clampScale(percent + 100 * (dx * side * x + dy * vertical * y) / (x * x + y * y))
}

export function relativePoint(x: number, y: number, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>) {
  if (rect.width <= 0 || rect.height <= 0) return null
  return { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height }
}

export function previewFrame(available: {width:number, height:number}, percent: number, anchor?: Point) {
  const zoom = Math.min(clampScale(percent) / 100, available.width / base.width, available.height / base.height)
  const width = base.width * zoom
  const height = base.height * zoom
  const x = anchor?.x ?? available.width / 2
  const y = anchor?.y ?? (available.height + height) / 2
  const foot = {
    x: Math.min(Math.max(width / 2, x), available.width - width / 2),
    y: Math.min(Math.max(height, y), available.height),
  }
  return { foot, width, height, percent: zoom * 100 }
}

export function gesture() {
  let start: {x:number, y:number, id:number} | undefined
  let dragging = false
  return {
    begin(x: number, y: number, id: number) { start = {x, y, id}; dragging = false },
    move(x: number, y: number, id: number) {
      if (!start || start.id !== id || dragging || Math.hypot(x - start.x, y - start.y) <= 8) return false
      dragging = true
      return true
    },
    cancel() { start = undefined; dragging = false },
    finish(id: number) {
      if (start?.id !== id) return false
      const click = !dragging
      start = undefined
      return click
    },
  }
}
