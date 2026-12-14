/** 浏览器内性能测试工具：滚动帧率、DOM 节点数、内存、阶段耗时 */

export const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r))
export const twoFrames = async () => {
  await nextFrame()
  await nextFrame()
}

export function countDomNodes(root: Element): number {
  return root.querySelectorAll('*').length
}

export function memoryMB(): number | null {
  const m = (performance as any).memory
  return m ? Math.round((m.usedJSHeapSize / 1048576) * 10) / 10 : null
}

export interface ScrollResult {
  frames: number
  fps: number
  avgFrameMs: number
  p95FrameMs: number
  maxFrameMs: number
  /** 超过 50ms 的长帧个数（肉眼可感知的卡顿） */
  longFrames: number
  rangePx: number
}

/**
 * 以固定速度自动滚动并记录每帧间隔。
 * speed 为每帧像素；到达底部后回到顶部继续，直到 duration 结束。
 */
export async function measureScroll(el: HTMLElement, duration = 4000, speed = 600): Promise<ScrollResult> {
  el.scrollTop = 0
  await twoFrames()
  const deltas: number[] = []
  const max = el.scrollHeight - el.clientHeight
  let last = performance.now()
  const start = last
  let y = 0
  await new Promise<void>((resolve) => {
    const tick = (now: number) => {
      deltas.push(now - last)
      last = now
      y += speed
      if (y > max) y = 0
      el.scrollTop = y
      if (now - start < duration) requestAnimationFrame(tick)
      else resolve()
    }
    requestAnimationFrame(tick)
  })
  deltas.shift() // 丢弃首帧
  const sorted = [...deltas].sort((a, b) => a - b)
  const sum = deltas.reduce((a, b) => a + b, 0)
  return {
    frames: deltas.length,
    fps: Math.round((deltas.length / sum) * 1000 * 10) / 10,
    avgFrameMs: Math.round((sum / deltas.length) * 100) / 100,
    p95FrameMs: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 100) / 100,
    maxFrameMs: Math.round(sorted[sorted.length - 1] * 100) / 100,
    longFrames: deltas.filter((d) => d > 50).length,
    rangePx: max,
  }
}
