import type { AggregateFn, AggregateType, GroupRow } from '../types'
import { aggregate } from './aggregate'

export interface AggSpec {
  key: string
  get: (row: any) => unknown
  type: AggregateType | AggregateFn
}

export const isGroupRow = (r: any): r is GroupRow => r != null && r.__group === true

/**
 * 把"已按分组列排好序"的行拍平成 [分组头, 行, 行, 分组头, ...]。
 * 收起的分组只保留分组头；聚合值在分组头上计算（始终基于整组，不受收起影响）。
 */
export function buildGroups(
  rows: readonly any[],
  getGroupValue: (row: any) => unknown,
  aggSpecs: AggSpec[],
  collapsed: ReadonlySet<string>,
  labelOf: (value: unknown) => string = (v) => (v === null || v === undefined || v === '' ? '（空）' : String(v)),
): any[] {
  const out: any[] = []
  let i = 0
  const n = rows.length
  while (i < n) {
    const value = getGroupValue(rows[i])
    const text = value === null || value === undefined ? '' : String(value)
    let j = i + 1
    while (j < n) {
      const v = getGroupValue(rows[j])
      if ((v === null || v === undefined ? '' : String(v)) !== text) break
      j++
    }
    const slice = i === 0 && j === n ? rows : rows.slice(i, j)
    const key = `__group:${text}`
    const aggs: Record<string, unknown> = {}
    for (const s of aggSpecs) aggs[s.key] = aggregate(slice, s.get, s.type)
    const isCollapsed = collapsed.has(key)
    out.push({ __group: true, key, value, label: labelOf(value), count: j - i, aggs, collapsed: isCollapsed } as GroupRow)
    if (!isCollapsed) for (let k = i; k < j; k++) out.push(rows[k])
    i = j
  }
  return out
}
