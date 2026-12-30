/**
 * 列式数据：把"行对象数组"里参与排序 / 筛选的列抽成平铺数组，供 Worker 使用。
 *  - num ：Float64Array，空值为 NaN（可零拷贝 transfer）
 *  - bool：Float64Array，0 / 1
 *  - str ：用 \u0000 连接成一个大字符串（结构化克隆一个大字符串远比克隆 50 万个小字符串便宜），空值为 \u0001
 *  - day ：同 str，但已规范化为 YYYY-MM-DD（日期筛选）
 */
import type { FilterOperator, FilterType } from '../types'
import { makeTest, toDay } from './data'
import { sortIndices, type KeySpec, type SortMeta } from './sortCore'

export type Repr = 'num' | 'str' | 'day' | 'bool'
export const SEP = '\u0000'
export const NULL_MARK = '\u0001'
// eslint-disable-next-line no-control-regex
const BAD = /[\u0000\u0001]/

export interface ColPayload {
  repr: Repr
  f64?: Float64Array
  str?: string
}
export interface ColData {
  repr: Repr
  f64?: Float64Array
  strs?: Array<string | null>
}

export const reprForFilter = (t: FilterType): Repr => (t === 'number' ? 'num' : t === 'boolean' ? 'bool' : t === 'date' ? 'day' : 'str')

const clean = (s: string) => (BAD.test(s) ? s.replace(/[\u0000\u0001]/g, '') : s)

function extractStr(rows: readonly any[], get: (row: any) => unknown, day: boolean): string {
  const n = rows.length
  const parts = new Array<string>(n)
  for (let i = 0; i < n; i++) {
    const v = get(rows[i])
    if (v === null || v === undefined || v === '') {
      parts[i] = NULL_MARK
      continue
    }
    if (day) {
      const d = toDay(v)
      parts[i] = d === '' ? NULL_MARK : d
    } else {
      parts[i] = clean(v instanceof Date ? v.toISOString() : String(v))
    }
  }
  return parts.join(SEP)
}

/** 按指定表示抽取一列 */
export function extractColumn(rows: readonly any[], get: (row: any) => unknown, repr: Repr): ColPayload {
  const n = rows.length
  if (repr === 'str' || repr === 'day') return { repr, str: extractStr(rows, get, repr === 'day') }
  const f64 = new Float64Array(n)
  if (repr === 'bool') {
    for (let i = 0; i < n; i++) f64[i] = get(rows[i]) ? 1 : 0
  } else {
    for (let i = 0; i < n; i++) {
      const v = get(rows[i])
      f64[i] = v === null || v === undefined || v === '' ? NaN : v instanceof Date ? v.getTime() : Number(v)
    }
  }
  return { repr, f64 }
}

/**
 * 为排序抽取：能表示成数字（number / boolean / Date / 空值）就用 num，
 * 遇到第一个无法数字化的值立即改用 str，和 sortRows 的规范化规则一致。
 */
export function extractForSort(rows: readonly any[], get: (row: any) => unknown): ColPayload {
  const n = rows.length
  const f64 = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const v = get(rows[i])
    if (v === null || v === undefined || v === '') f64[i] = NaN
    else if (typeof v === 'number') f64[i] = v
    else if (typeof v === 'boolean') f64[i] = v ? 1 : 0
    else if (v instanceof Date) f64[i] = v.getTime()
    else return { repr: 'str', str: extractStr(rows, get, false) }
  }
  return { repr: 'num', f64 }
}

export function toColData(p: ColPayload): ColData {
  if (p.f64) return { repr: p.repr, f64: p.f64 }
  const strs = (p.str ?? '').split(SEP) as Array<string | null>
  for (let i = 0; i < strs.length; i++) if (strs[i] === NULL_MARK) strs[i] = null
  return { repr: p.repr, strs }
}

/* ------------------------------ 在列式数据上运行 筛选 + 排序 ------------------------------ */
export interface ColumnarFilterCond {
  /** 列在 cols 里的键（`${key}|${repr}`） */
  ck: string
  ftype: FilterType
  op: FilterOperator
  value: unknown
}
export interface ColumnarSpec {
  filter: { logic: 'and' | 'or'; conds: ColumnarFilterCond[] } | null
  sorts: Array<{ ck: string; dir: 1 | -1 }>
}

const getter = (c: ColData): ((i: number) => unknown) => {
  if (c.f64) {
    const f = c.f64
    return (i) => (f[i] !== f[i] ? null : f[i]) // NaN → null
  }
  const s = c.strs!
  return (i) => s[i]
}

/** 返回满足筛选条件、并按 sorts 排好序的"原始行下标" */
export function runColumnar(cols: Map<string, ColData>, n: number, spec: ColumnarSpec): { idx: Uint32Array; meta: SortMeta } {
  let sel: Uint32Array | null = null

  if (spec.filter && spec.filter.conds.length) {
    const tests = spec.filter.conds.map((c) => {
      const col = cols.get(c.ck)
      if (!col) throw new Error(`Worker 缺少列 ${c.ck}`)
      const get = getter(col)
      const test = makeTest(c.ftype, c.op, c.value)
      return (i: number) => test(get(i))
    })
    const out = new Uint32Array(n)
    let m = 0
    const and = spec.filter.logic === 'and'
    for (let i = 0; i < n; i++) {
      let ok = and
      for (let t = 0; t < tests.length; t++) {
        const r = tests[t](i)
        if (and) {
          if (!r) { ok = false; break }
        } else if (r) { ok = true; break }
      }
      if (ok) out[m++] = i
    }
    sel = out.subarray(0, m)
  }

  const m = sel ? sel.length : n
  const keys: KeySpec[] = spec.sorts.map((s) => {
    const col = cols.get(s.ck)
    if (!col) throw new Error(`Worker 缺少列 ${s.ck}`)
    if (!sel) return { dir: s.dir, vals: col.f64 ?? col.strs! }
    if (col.f64) {
      const v = new Float64Array(m)
      for (let i = 0; i < m; i++) v[i] = col.f64[sel[i]]
      return { dir: s.dir, vals: v }
    }
    const v = new Array<string | null>(m)
    for (let i = 0; i < m; i++) v[i] = col.strs![sel[i]]
    return { dir: s.dir, vals: v }
  })

  const { idx, meta } = sortIndices(m, keys)
  if (sel) for (let i = 0; i < m; i++) idx[i] = sel[idx[i]]
  return { idx, meta }
}
