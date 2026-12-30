import type { SortMetaInfo } from './data'

export type RowCmp = (a: any, b: any) => number

/** 由上一次全量排序记录下来的规格，构造"行对行"比较器（与 sortIndices 的顺序一致） */
export function makeRowComparator(meta: SortMetaInfo): RowCmp {
  const specs = meta.specs
  return (a, b) => {
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i]
      if (s.custom) {
        const c = s.dir * s.custom(a, b)
        if (c !== 0) return c
        continue
      }
      const p = s.get(a)
      const q = s.get(b)
      if (p === q) continue
      const pn = p === null || p === undefined
      const qn = q === null || q === undefined
      if (pn || qn) {
        if (pn && qn) continue
        return pn ? 1 : -1 // 空值恒在最后，与方向无关
      }
      const c = s.dir * s.compare(p, q)
      if (c !== 0) return c
    }
    return 0
  }
}

/**
 * 把某一行在"已排序数组"里就地移动到新位置。
 * - 先检查它与左右邻居是否仍然有序（大多数编辑不会改变顺序），有序则 O(1)；
 * - 否则 O(n) 定位 + 二分查找新位置 + 两次 splice（memmove），远比 O(n log n) 重排便宜。
 * 并列时插在同值元素之后（全量重排会保持原始相对顺序，二者在并列项上可能不同）。
 */
export function repositionRow(arr: any[], row: any, cmp: RowCmp, hint = -1): { found: boolean; moved: boolean } {
  const from = hint >= 0 && arr[hint] === row ? hint : arr.indexOf(row)
  if (from < 0) return { found: false, moved: false }
  const n = arr.length
  if ((from === 0 || cmp(arr[from - 1], row) <= 0) && (from === n - 1 || cmp(row, arr[from + 1]) <= 0)) {
    return { found: true, moved: false }
  }
  arr.splice(from, 1)
  let lo = 0
  let hi = arr.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (cmp(row, arr[mid]) < 0) hi = mid
    else lo = mid + 1
  }
  arr.splice(lo, 0, row)
  return { found: true, moved: true }
}
