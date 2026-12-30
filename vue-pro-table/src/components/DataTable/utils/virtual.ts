/**
 * 虚拟滚动的"高度模型"。
 *
 * - 所有行等高时：O(1) 计算，不分配任何数组；
 * - 存在不等高行（如展开行）时：使用前缀和数组 offsets[i] = 第 i 行顶部距离，
 *   通过二分查找把 scrollTop 映射为行号，O(log n)。
 */
/** 高度模型的最小接口：等高 / 前缀和 / Fenwick（变高行）都满足它 */
export interface HeightLike {
  readonly count: number
  readonly total: number
  offsetOf(i: number): number
  heightOf(i: number): number
  indexAt(y: number): number
}

export class HeightModel implements HeightLike {
  constructor(
    public readonly count: number,
    public readonly base: number,
    private readonly offsets: Float64Array | null = null,
  ) {}

  get total(): number {
    return this.offsets ? this.offsets[this.count] : this.count * this.base
  }

  offsetOf(i: number): number {
    return this.offsets ? this.offsets[i] : i * this.base
  }

  heightOf(i: number): number {
    return this.offsets ? this.offsets[i + 1] - this.offsets[i] : this.base
  }

  /** 返回满足 offsetOf(i) <= y 的最大 i，结果夹在 [0, count-1] */
  indexAt(y: number): number {
    const n = this.count
    if (n === 0) return 0
    if (y <= 0) return 0
    const o = this.offsets
    if (!o) return Math.min(n - 1, Math.floor(y / this.base))
    let lo = 0
    let hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (o[mid] <= y) lo = mid
      else hi = mid - 1
    }
    return lo
  }
}

/** 根据每行高度构建前缀和 */
export function buildOffsets(count: number, heightOf: (i: number) => number): Float64Array {
  const offsets = new Float64Array(count + 1)
  let acc = 0
  for (let i = 0; i < count; i++) {
    offsets[i] = acc
    acc += heightOf(i)
  }
  offsets[count] = acc
  return offsets
}

/** 可视区 + overscan 对应的 [start, end) */
export function computeRange(
  model: HeightLike,
  scrollTop: number,
  viewportHeight: number,
  overscan: number,
): { start: number; end: number } {
  if (model.count === 0) return { start: 0, end: 0 }
  const start = Math.max(0, model.indexAt(scrollTop) - overscan)
  const end = Math.min(model.count, model.indexAt(scrollTop + viewportHeight) + 1 + overscan)
  return { start, end }
}
