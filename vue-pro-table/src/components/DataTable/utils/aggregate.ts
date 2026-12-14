import type { AggregateFn, AggregateType } from '../types'

const round = (n: number) => Math.round(n * 1e8) / 1e8 // 抹平 0.1+0.2 这类浮点误差

/** 对一组行做聚合；空值（null/''/NaN）不参与 */
export function aggregate(
  rows: readonly any[],
  get: (row: any) => unknown,
  type: AggregateType | AggregateFn,
): unknown {
  if (typeof type === 'function') return type(rows)
  let sum = 0
  let n = 0
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < rows.length; i++) {
    const raw = get(rows[i])
    if (raw === null || raw === undefined || raw === '') continue
    if (type === 'count') {
      n++
      continue
    }
    const v = typeof raw === 'number' ? raw : Number(raw)
    if (Number.isNaN(v)) continue
    n++
    sum += v
    if (v < min) min = v
    if (v > max) max = v
  }
  switch (type) {
    case 'count': return n
    case 'sum': return round(sum)
    case 'avg': return n ? round(sum / n) : null
    case 'min': return n ? min : null
    case 'max': return n ? max : null
  }
}

export function formatAggregate(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return v.toLocaleString(undefined, { maximumFractionDigits: 2 })
  return String(v)
}
