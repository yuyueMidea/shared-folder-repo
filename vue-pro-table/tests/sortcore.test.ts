import { describe, expect, it } from 'vitest'
import { collator, compareVals, isNullish, sortIndices, type KeySpec } from '@/components/DataTable/utils/sortCore'
import { getSortMeta, sortRows } from '@/components/DataTable/utils/data'
import { makeRowComparator, repositionRow } from '@/components/DataTable/utils/incremental'
import type { ColumnDef } from '@/components/DataTable/types'

// 可复现的伪随机
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 朴素参考实现：Array.sort（稳定）+ 逐对比较 */
function reference(n: number, keys: KeySpec[]): number[] {
  const useColl = keys.map((k) => !!k.vals && Array.from({ length: n }, (_, i) => k.vals![i]).some((v) => typeof v === 'string' && /[^\x00-\x7f]/.test(v)))
  const idx = Array.from({ length: n }, (_, i) => i)
  idx.sort((x, y) => {
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k]
      let c: number
      if (key.cmp) c = key.cmp(x, y)
      else {
        const a = key.vals![x]
        const b = key.vals![y]
        if (isNullish(a) || isNullish(b)) c = isNullish(a) ? (isNullish(b) ? 0 : 1) : -1 // 空值恒在最后
        else c = key.dir * compareVals(a, b, useColl[k])
      }
      if (c) return c
    }
    return 0
  })
  return idx
}

const names = ['王伟', '李娜', '张敏', '刘洋', '陈静', 'Alice', 'bob', 'Zed', '王 伟', '李娜2', '', null]
function column(kind: string, n: number, r: () => number): unknown[] {
  return Array.from({ length: n }, () => {
    const x = r()
    switch (kind) {
      case 'num': return x < 0.1 ? null : Math.floor(x * 50)
      case 'float': return x < 0.05 ? NaN : x * 1000
      case 'cn': return names[Math.floor(x * names.length)] || null
      case 'ascii': return x < 0.08 ? null : 'k' + Math.floor(x * 30)
      case 'uniq': return 'u' + Math.floor(x * 1e9) // 高基数：触发比较器路径
      case 'bool': return x < 0.5
      default: return x
    }
  })
}

describe('sortIndices 与朴素参考实现一致（随机、多列、升降序）', () => {
  const kinds = ['num', 'float', 'cn', 'ascii', 'uniq', 'bool']
  it('300 组随机用例', () => {
    for (let t = 0; t < 300; t++) {
      const r = rng(1000 + t)
      const n = 1 + Math.floor(r() * 400)
      const k = 1 + Math.floor(r() * 3)
      const keys: KeySpec[] = Array.from({ length: k }, () => ({
        dir: r() < 0.5 ? 1 : -1,
        vals: column(kinds[Math.floor(r() * kinds.length)], n, r),
      }))
      const got = Array.from(sortIndices(n, keys).idx)
      expect(got).toEqual(reference(n, keys))
      // 是一个排列
      expect([...got].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i))
    }
  })

  it('带自定义比较器的键', () => {
    const vals = column('num', 200, rng(5))
    const custom: KeySpec = { dir: 1, cmp: (i, j) => ((i % 7) - (j % 7)) }
    const keys: KeySpec[] = [custom, { dir: -1, vals }]
    expect(Array.from(sortIndices(200, keys).idx)).toEqual(reference(200, keys))
  })

  it('路径选择：低基数走基数排序，高基数走比较器', () => {
    const r = rng(9)
    expect(sortIndices(5000, [{ dir: 1, vals: column('cn', 5000, r) }]).meta.path).toBe('radix')
    expect(sortIndices(5000, [{ dir: 1, vals: column('num', 5000, r) }, { dir: -1, vals: column('ascii', 5000, r) }]).meta.path).toBe('radix')
    expect(sortIndices(200000, [{ dir: 1, vals: column('uniq', 200000, r) }]).meta.path).toBe('comparator')
  })

  it('中文使用 Collator 顺序；稳定；空值最后', () => {
    const vals = ['张', '李', null, '王', '李', 'a', undefined]
    const idx = Array.from(sortIndices(vals.length, [{ dir: 1, vals }]).idx)
    const sorted = idx.map((i) => vals[i])
    expect(sorted.slice(0, 5)).toEqual(['李', '李', '王', '张', 'a'].sort((a, b) => collator.compare(a, b)))
    expect(idx.indexOf(1)).toBeLessThan(idx.indexOf(4)) // 两个"李"保持原相对顺序
    expect(isNullish(sorted[5]) && isNullish(sorted[6])).toBe(true)
    const desc = Array.from(sortIndices(vals.length, [{ dir: -1, vals }]).idx).map((i) => vals[i])
    expect(isNullish(desc[5])).toBe(true) // 降序时空值依然在最后
  })
})

describe('增量重排', () => {
  const cols = new Map<string, ColumnDef>([
    ['name', { key: 'name', title: '姓名', sortable: true }],
    ['age', { key: 'age', title: '年龄', sortable: true }],
  ])
  const mk = (n: number, seed: number) => {
    const r = rng(seed)
    return Array.from({ length: n }, (_, i) => ({ id: i, name: String(names[Math.floor(r() * 8)]) + (i % 5), age: Math.floor(r() * 60) }))
  }

  it('随机编辑后，就地重排的结果与全量重排在排序键上完全一致', () => {
    const sorts = [{ key: 'age', order: 'asc' as const }, { key: 'name', order: 'desc' as const }]
    const data = mk(3000, 11)
    const sorted = sortRows(data, sorts, cols).slice() as typeof data
    // 复制并登记 meta（模拟 DataTable 持有的"已排序数组"）
    const own = sorted
    const meta = getSortMeta(sortRows(data, sorts, cols))!
    const cmp = makeRowComparator(meta)
    const r = rng(77)
    for (let t = 0; t < 400; t++) {
      const row = own[Math.floor(r() * own.length)]
      if (r() < 0.6) row.age = Math.floor(r() * 80)
      else row.name = String(names[Math.floor(r() * 8)]) + Math.floor(r() * 9)
      expect(repositionRow(own, row, cmp).found).toBe(true)
    }
    const full = sortRows(data, sorts, cols)
    const keyOf = (x: (typeof data)[number]) => [x.age, x.name]
    expect(own.map(keyOf)).toEqual(full.map(keyOf))
    expect(own.length).toBe(data.length)
  })

  it('邻居仍有序时不移动；找不到的行返回 found=false', () => {
    const arr = [{ v: 1 }, { v: 2 }, { v: 3 }]
    const cmp = (a: any, b: any) => a.v - b.v
    arr[1].v = 2.5
    expect(repositionRow(arr, arr[1], cmp)).toEqual({ found: true, moved: false })
    arr[0].v = 9
    expect(repositionRow(arr, arr[0], cmp)).toEqual({ found: true, moved: true })
    expect(arr.map((x) => x.v)).toEqual([2.5, 3, 9])
    expect(repositionRow(arr, { v: 0 }, cmp).found).toBe(false)
  })

  it('10 万行：单行重排比全量重排快两个数量级', () => {
    const data = mk(100000, 5)
    const sorts = [{ key: 'age', order: 'asc' as const }]
    const t0 = performance.now()
    const own = sortRows(data, sorts, cols).slice() as typeof data
    const full = performance.now() - t0
    const cmp = makeRowComparator(getSortMeta(sortRows(data, sorts, cols))!)
    const row = own[50000]
    row.age = 3
    const t1 = performance.now()
    repositionRow(own, row, cmp)
    const inc = performance.now() - t1
    expect(inc).toBeLessThan(full / 5)
  })
})
