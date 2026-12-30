/**
 * 服务端"无限滚动 + 窗口缓存"：数据按固定大小的块（block）加载并缓存，
 * 只保留最近使用的 maxBlocks 块，行数再多内存也有上限。
 */
export class BlockCache<T = any> {
  readonly blocks = new Map<number, { rows: T[]; tick: number }>()
  readonly pending = new Map<number, AbortController>()
  private tick = 0

  constructor(public blockSize: number, public maxBlocks: number) {}

  rowAt(i: number): T | undefined {
    const b = Math.floor(i / this.blockSize)
    const blk = this.blocks.get(b)
    return blk ? blk.rows[i - b * this.blockSize] : undefined
  }
  has(b: number) {
    return this.blocks.has(b)
  }
  set(b: number, rows: T[]) {
    this.blocks.set(b, { rows, tick: ++this.tick })
  }
  touch(b: number) {
    const x = this.blocks.get(b)
    if (x) x.tick = ++this.tick
  }

  /** 覆盖 [start, end) 行所需的块号，前后各多取 prefetch 块 */
  needed(start: number, end: number, total: number, prefetch = 1): number[] {
    if (total <= 0) return [0]
    const maxBlock = Math.ceil(total / this.blockSize) - 1
    const first = Math.max(0, Math.floor(start / this.blockSize) - prefetch)
    const last = Math.min(maxBlock, Math.floor(Math.max(start, end - 1) / this.blockSize) + prefetch)
    const out: number[] = []
    for (let b = first; b <= last; b++) out.push(b)
    return out
  }

  /** 淘汰最久未使用且不在 keep 里的块，返回被淘汰的块号 */
  evict(keep: ReadonlySet<number>): number[] {
    const removed: number[] = []
    if (this.blocks.size <= this.maxBlocks) return removed
    const cand = [...this.blocks.entries()].filter(([b]) => !keep.has(b)).sort((a, b) => a[1].tick - b[1].tick)
    for (const [b] of cand) {
      if (this.blocks.size <= this.maxBlocks) break
      this.blocks.delete(b)
      removed.push(b)
    }
    return removed
  }
  /** 取消不再需要的在途请求 */
  abortOutside(keep: ReadonlySet<number>) {
    for (const [b, c] of this.pending) {
      if (!keep.has(b)) {
        c.abort()
        this.pending.delete(b)
      }
    }
  }
  clear() {
    for (const c of this.pending.values()) c.abort()
    this.pending.clear()
    this.blocks.clear()
  }
  loaded(): T[] {
    const out: T[] = []
    for (const b of [...this.blocks.keys()].sort((x, y) => x - y)) out.push(...this.blocks.get(b)!.rows)
    return out
  }
}

/**
 * 长度等于总行数的"稀疏数组视图"（Proxy）：按下标读取时才去缓存里取，
 * 不会为 500 万行分配 500 万个槽位。未加载的行返回 undefined。
 * 仅实现组件用到的少量数组方法（slice / find / filter 只遍历已加载的行）。
 */
export function createWindowRows<T>(cache: BlockCache<T>, getTotal: () => number): any[] {
  const loaded = () => cache.loaded()
  return new Proxy([] as any[], {
    get(target, key) {
      if (key === 'length') return getTotal()
      if (typeof key === 'string' && key.length && key.charCodeAt(0) >= 48 && key.charCodeAt(0) <= 57) return cache.rowAt(Number(key))
      if (key === 'slice') return (a = 0, b = getTotal()) => { const o: T[] = []; for (let i = a; i < Math.min(b, getTotal()); i++) { const r = cache.rowAt(i); if (r !== undefined) o.push(r) } return o }
      if (key === 'find') return (fn: (r: T) => boolean) => loaded().find(fn)
      if (key === 'filter') return (fn: (r: T) => boolean) => loaded().filter(fn)
      return Reflect.get(target, key)
    },
  })
}
