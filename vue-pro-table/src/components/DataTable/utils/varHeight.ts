import type { HeightLike } from './virtual'

/**
 * 变高行的高度存储：Fenwick（树状数组）。
 * - 单行高度被实测值修正：O(log n)（等高模型 / 前缀和数组都需要 O(n) 重建）；
 * - offsetOf(i) 前缀和：O(log n)；
 * - indexAt(y)：在树上直接"下降"定位，O(log n)，不需要额外二分。
 * 滚动时不断有新行进入视口被测量，高度修正非常频繁，所以必须是对数级更新。
 */
export class VarHeights {
  readonly n: number
  private hs: Float64Array
  private tree: Float64Array
  private top: number

  constructor(n: number, init: (i: number) => number) {
    this.n = n
    this.hs = new Float64Array(n)
    this.tree = new Float64Array(n + 1)
    for (let i = 0; i < n; i++) {
      const h = init(i)
      this.hs[i] = h
      this.tree[i + 1] += h
      const j = i + 1 + ((i + 1) & -(i + 1))
      if (j <= n) this.tree[j] += this.tree[i + 1]
    }
    // O(n) 建树：上面的循环在 tree[i+1] 被完全累计之前就向上传播，需要修正，因此改用标准做法重建
    this.tree.fill(0)
    for (let i = 1; i <= n; i++) this.tree[i] += this.hs[i - 1]
    for (let i = 1; i <= n; i++) {
      const j = i + (i & -i)
      if (j <= n) this.tree[j] += this.tree[i]
    }
    let t = 1
    while (t * 2 <= n) t *= 2
    this.top = n ? t : 0
  }

  get(i: number): number {
    return this.hs[i]
  }

  /** 设置第 i 行高度，返回变化量 */
  set(i: number, h: number): number {
    const d = h - this.hs[i]
    if (d === 0) return 0
    this.hs[i] = h
    for (let k = i + 1; k <= this.n; k += k & -k) this.tree[k] += d
    return d
  }

  /** 前 i 行高度之和 */
  prefix(i: number): number {
    let s = 0
    for (let k = i; k > 0; k -= k & -k) s += this.tree[k]
    return s
  }

  get total(): number {
    return this.prefix(this.n)
  }

  /** 满足 prefix(i) <= y 的最大 i（夹在 [0, n-1]） */
  indexAt(y: number): number {
    if (this.n === 0 || y <= 0) return 0
    let pos = 0
    let rest = y
    for (let step = this.top; step > 0; step >>= 1) {
      const nxt = pos + step
      if (nxt <= this.n && this.tree[nxt] <= rest) {
        pos = nxt
        rest -= this.tree[nxt]
      }
    }
    return Math.min(pos, this.n - 1)
  }

  /** 每次高度变化后生成一个新的轻量视图，使依赖它的 computed 能感知变化 */
  view(): HeightLike {
    const s = this
    return {
      count: s.n,
      total: s.total,
      offsetOf: (i) => s.prefix(i),
      heightOf: (i) => s.hs[i],
      indexAt: (y) => s.indexAt(y),
    }
  }
}
