/**
 * 排序核心（主线程 sortRows 与 Worker 共用）。
 *
 * 策略
 *  1. 每个排序列先"分析"一遍：统计去重值，并判断是否含非 ASCII（决定是否使用 Intl.Collator）；
 *  2. 去重值较少（姓名、部门、城市、状态…）时，只对"去重值"排序一次，得到每行的整数名次 rank；
 *     —— 把 n 次昂贵的 collator 比较，变成 D（去重数）·logD 次；
 *  3. 所有排序键都有 rank 时，用 LSD 基数排序（每键一趟稳定计数排序），复杂度 O(k·(n+D))，不再是 O(n log n)；
 *  4. 否则退化为比较器排序（有 rank 的键用整数比较，没有的键用值比较）。
 * 空值（null / undefined / NaN）恒排在最后；排序稳定。
 */
export type SortVals = ArrayLike<unknown>

export interface KeySpec {
  dir: 1 | -1
  /** 已规范化的列值：number | boolean | string | null */
  vals?: SortVals
  /** 自定义比较器（返回已乘过 dir 的结果） */
  cmp?: (i: number, j: number) => number
}
export interface SortMeta {
  /** 与 keys 一一对应：该列是否使用了 Intl.Collator（自定义比较器为 false） */
  collator: boolean[]
  /** 实际走的路径，便于测试与性能诊断 */
  path: 'none' | 'radix' | 'comparator'
}

export const collator = new Intl.Collator('zh-Hans-CN', { numeric: true })
// eslint-disable-next-line no-control-regex
export const NON_ASCII = /[^\x00-\x7f]/

const TYPE_ORDER: Record<string, number> = { number: 0, boolean: 1, string: 2 }

export const isNullish = (v: unknown) => v === null || v === undefined || (typeof v === 'number' && v !== v)

/** 同类型按值比较；跨类型 number < boolean < string（只在脏数据时出现） */
export function compareVals(a: unknown, b: unknown, useCollator: boolean): number {
  const ta = typeof a
  if (ta === typeof b) {
    if (ta === 'string') return useCollator ? collator.compare(a as string, b as string) : (a as string) < (b as string) ? -1 : a === b ? 0 : 1
    if (ta === 'number') return (a as number) < (b as number) ? -1 : a === b ? 0 : 1
    return Number(a) - Number(b)
  }
  return (TYPE_ORDER[ta] ?? 3) - (TYPE_ORDER[typeof b] ?? 3)
}

interface Analyzed {
  ranks: Int32Array | null // -1 表示空值
  D: number
  useCollator: boolean
}

/** collator 比较昂贵：去重值超过该上限就不做 rank（改走比较器） */
const COLLATOR_RANK_LIMIT = 8192

function analyze(vals: SortVals, n: number): Analyzed {
  const rankLimit = Math.max(4096, n >> 1)
  const ids = new Int32Array(n)
  const map = new Map<unknown, number>()
  let overflow = false
  let useCollator = false
  for (let i = 0; i < n; i++) {
    const v = vals[i]
    if (isNullish(v)) {
      ids[i] = -1
      continue
    }
    let id = map.get(v)
    if (id === undefined) {
      if (typeof v === 'string' && !useCollator && NON_ASCII.test(v)) useCollator = true
      if (!overflow) {
        if (map.size >= rankLimit) overflow = true
        else {
          id = map.size
          map.set(v, id)
        }
      }
    }
    ids[i] = id === undefined ? -2 : id
  }
  if (overflow || (useCollator && map.size > COLLATOR_RANK_LIMIT)) return { ranks: null, D: 0, useCollator }

  const keys = Array.from(map.keys())
  const D = keys.length
  const order = new Array<number>(D)
  for (let i = 0; i < D; i++) order[i] = i
  order.sort((x, y) => compareVals(keys[x], keys[y], useCollator))
  const rankOfId = new Int32Array(D)
  for (let r = 0; r < D; r++) rankOfId[order[r]] = r
  const ranks = new Int32Array(n)
  for (let i = 0; i < n; i++) ranks[i] = ids[i] < 0 ? -1 : rankOfId[ids[i]]
  return { ranks, D, useCollator }
}

/** 稳定计数排序一趟：按 ranks 把 src 排到 dst（desc 时反转名次；空值始终最后） */
function countingPass(src: Uint32Array, dst: Uint32Array, ranks: Int32Array, D: number, dir: 1 | -1) {
  const n = src.length
  const counts = new Uint32Array(D + 2)
  for (let i = 0; i < n; i++) {
    const r = ranks[src[i]]
    counts[(r < 0 ? D : dir === 1 ? r : D - 1 - r) + 1]++
  }
  for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1]
  for (let i = 0; i < n; i++) {
    const row = src[i]
    const r = ranks[row]
    dst[counts[r < 0 ? D : dir === 1 ? r : D - 1 - r]++] = row
  }
}

export function sortIndices(n: number, keys: KeySpec[]): { idx: Uint32Array; meta: SortMeta } {
  const meta: SortMeta = { collator: keys.map(() => false), path: 'none' }
  let idx = new Uint32Array(n)
  for (let i = 0; i < n; i++) idx[i] = i
  if (!keys.length || n < 2) return { idx, meta }

  const analyzed = keys.map((k, i) => {
    if (!k.vals) return null
    const a = analyze(k.vals, n)
    meta.collator[i] = a.useCollator
    return a
  })

  // 全部键都有名次：基数排序
  if (analyzed.every((a) => a && a.ranks)) {
    let tmp = new Uint32Array(n)
    for (let k = keys.length - 1; k >= 0; k--) {
      const a = analyzed[k]!
      countingPass(idx, tmp, a.ranks!, a.D, keys[k].dir)
      ;[idx, tmp] = [tmp, idx]
    }
    meta.path = 'radix'
    return { idx, meta }
  }

  // 比较器排序
  const fns = keys.map((k, i) => {
    if (k.cmp) return k.cmp
    const a = analyzed[i]!
    const dir = k.dir
    if (a.ranks) {
      const r = a.ranks
      return (x: number, y: number) => {
        const p = r[x]
        const q = r[y]
        if (p === q) return 0
        if (p < 0) return 1
        if (q < 0) return -1
        return p < q ? -dir : dir
      }
    }
    const vals = k.vals!
    const uc = a.useCollator
    return (x: number, y: number) => {
      const p = vals[x]
      const q = vals[y]
      if (p === q) return 0
      if (isNullish(p)) return isNullish(q) ? 0 : 1
      if (isNullish(q)) return -1
      return dir * compareVals(p, q, uc)
    }
  })
  const arr = Array.from(idx)
  if (fns.length === 1) arr.sort(fns[0])
  else {
    arr.sort((x, y) => {
      for (let k = 0; k < fns.length; k++) {
        const c = fns[k](x, y)
        if (c !== 0) return c
      }
      return 0
    })
  }
  meta.path = 'comparator'
  return { idx: Uint32Array.from(arr), meta }
}
