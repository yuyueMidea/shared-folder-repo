import type {
  ColumnDef, FilterCondition, FilterOperator, FilterState, FilterType, SortState,
} from '../types'

/* ------------------------------ 取值 ------------------------------ */
const accessorCache = new Map<string, (row: any) => unknown>()

export function createAccessor(path: string): (row: any) => unknown {
  let fn = accessorCache.get(path)
  if (fn) return fn
  if (!path.includes('.')) {
    fn = (row) => row?.[path]
  } else {
    const parts = path.split('.')
    fn = (row) => {
      let v = row
      for (let i = 0; i < parts.length; i++) {
        if (v == null) return undefined
        v = v[parts[i]]
      }
      return v
    }
  }
  accessorCache.set(path, fn)
  return fn
}

export function getValue(row: any, def: ColumnDef): unknown {
  return createAccessor(def.dataIndex ?? def.key)(row)
}

export function setByPath(obj: any, path: string, value: unknown): void {
  const parts = path.split('.')
  let cur = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i]
    if (cur[p] == null || typeof cur[p] !== 'object') cur[p] = {}
    cur = cur[p]
  }
  cur[parts[parts.length - 1]] = value
}

export function inferFilterType(def: ColumnDef): FilterType {
  if (def.filterType) return def.filterType
  if (def.filterOptions) return 'select'
  return 'text'
}

/* ------------------------------ 运算符 ------------------------------ */
export interface OperatorMeta {
  value: FilterOperator
  label: string
  noValue?: boolean
  range?: boolean
  multi?: boolean
}

const EMPTY_OPS: OperatorMeta[] = [
  { value: 'isEmpty', label: '为空', noValue: true },
  { value: 'notEmpty', label: '不为空', noValue: true },
]

export const OPERATORS: Record<FilterType, OperatorMeta[]> = {
  text: [
    { value: 'contains', label: '包含' },
    { value: 'notContains', label: '不包含' },
    { value: 'equals', label: '等于' },
    { value: 'notEquals', label: '不等于' },
    { value: 'startsWith', label: '开头是' },
    { value: 'endsWith', label: '结尾是' },
    ...EMPTY_OPS,
  ],
  number: [
    { value: 'equals', label: '=' },
    { value: 'notEquals', label: '≠' },
    { value: 'gt', label: '>' },
    { value: 'gte', label: '≥' },
    { value: 'lt', label: '<' },
    { value: 'lte', label: '≤' },
    { value: 'between', label: '介于', range: true },
    ...EMPTY_OPS,
  ],
  select: [
    { value: 'in', label: '属于', multi: true },
    { value: 'notIn', label: '不属于', multi: true },
    ...EMPTY_OPS,
  ],
  date: [
    { value: 'equals', label: '等于' },
    { value: 'before', label: '早于' },
    { value: 'after', label: '晚于' },
    { value: 'between', label: '介于', range: true },
    ...EMPTY_OPS,
  ],
  boolean: [{ value: 'is', label: '是' }],
}

export function getOperatorMeta(type: FilterType, op: FilterOperator): OperatorMeta | undefined {
  return OPERATORS[type].find((o) => o.value === op)
}

export function defaultOperator(type: FilterType): FilterOperator {
  return OPERATORS[type][0].value
}

export function emptyValueFor(type: FilterType, op: FilterOperator): unknown {
  const meta = getOperatorMeta(type, op)
  if (meta?.range) return ['', '']
  if (meta?.multi) return []
  if (type === 'boolean') return true
  return ''
}

/* ------------------------------ 筛选 ------------------------------ */
const isBlank = (v: unknown) => v === undefined || v === null || v === ''

export function isConditionActive(c: FilterCondition): boolean {
  if (c.operator === 'isEmpty' || c.operator === 'notEmpty') return true
  const v = c.value
  if (Array.isArray(v)) return v.some((x) => !isBlank(x))
  if (typeof v === 'boolean') return true
  return !isBlank(v)
}

export function activeConditions(f: FilterState): FilterCondition[] {
  return f.conditions.filter(isConditionActive)
}

function toDay(x: unknown): string {
  if (x == null || x === '') return ''
  if (typeof x === 'number') return Number.isFinite(x) ? new Date(x).toISOString().slice(0, 10) : ''
  if (x instanceof Date) return Number.isNaN(x.getTime()) ? '' : x.toISOString().slice(0, 10)
  return String(x).slice(0, 10)
}

function makeTest(type: FilterType, op: FilterOperator, value: unknown): (x: unknown) => boolean {
  if (op === 'isEmpty') return (x) => isBlank(x) || (Array.isArray(x) && x.length === 0)
  if (op === 'notEmpty') return (x) => !(isBlank(x) || (Array.isArray(x) && x.length === 0))

  switch (type) {
    case 'text': {
      const q = String(value ?? '').toLowerCase()
      const s = (x: unknown) => (x == null ? '' : String(x).toLowerCase())
      switch (op) {
        case 'contains': return (x) => s(x).includes(q)
        case 'notContains': return (x) => !s(x).includes(q)
        case 'equals': return (x) => s(x) === q
        case 'notEquals': return (x) => s(x) !== q
        case 'startsWith': return (x) => s(x).startsWith(q)
        case 'endsWith': return (x) => s(x).endsWith(q)
      }
      break
    }
    case 'number': {
      const n = (x: unknown) => (isBlank(x) ? NaN : Number(x))
      if (op === 'between') {
        const [a, b] = (Array.isArray(value) ? value : []) as unknown[]
        const lo = isBlank(a) ? -Infinity : Number(a)
        const hi = isBlank(b) ? Infinity : Number(b)
        return (x) => {
          const v = n(x)
          return v >= lo && v <= hi
        }
      }
      const q = Number(value)
      switch (op) {
        case 'equals': return (x) => n(x) === q
        case 'notEquals': return (x) => n(x) !== q
        case 'gt': return (x) => n(x) > q
        case 'gte': return (x) => n(x) >= q
        case 'lt': return (x) => n(x) < q
        case 'lte': return (x) => n(x) <= q
      }
      break
    }
    case 'select': {
      const set = new Set((Array.isArray(value) ? value : [value]).map(String))
      if (op === 'in') return (x) => set.has(String(x))
      if (op === 'notIn') return (x) => !set.has(String(x))
      break
    }
    case 'boolean': {
      const b = value === true || value === 'true'
      return (x) => Boolean(x) === b
    }
    case 'date': {
      if (op === 'between') {
        const [a, b] = (Array.isArray(value) ? value : []) as unknown[]
        const lo = isBlank(a) ? '' : String(a)
        const hi = isBlank(b) ? '\uffff' : String(b)
        return (x) => {
          const d = toDay(x)
          return d !== '' && d >= lo && d <= hi
        }
      }
      const q = String(value ?? '')
      switch (op) {
        case 'equals': return (x) => toDay(x) === q
        case 'before': return (x) => { const d = toDay(x); return d !== '' && d < q }
        case 'after': return (x) => { const d = toDay(x); return d !== '' && d > q }
      }
      break
    }
  }
  return () => true
}

export function buildPredicate(
  filter: FilterState,
  cols: Map<string, ColumnDef>,
): ((row: any) => boolean) | null {
  const tests: Array<(row: any) => boolean> = []
  for (const c of activeConditions(filter)) {
    const def = cols.get(c.field)
    if (!def) continue
    const get = createAccessor(def.dataIndex ?? def.key)
    const test = makeTest(inferFilterType(def), c.operator, c.value)
    tests.push((row) => test(get(row)))
  }
  if (!tests.length) return null
  if (tests.length === 1) return tests[0]
  if (filter.logic === 'and') {
    return (row) => {
      for (let i = 0; i < tests.length; i++) if (!tests[i](row)) return false
      return true
    }
  }
  return (row) => {
    for (let i = 0; i < tests.length; i++) if (tests[i](row)) return true
    return false
  }
}

export function filterRows<T>(
  rows: readonly T[],
  filter: FilterState,
  cols: Map<string, ColumnDef>,
): readonly T[] {
  const pred = buildPredicate(filter, cols)
  if (!pred) return rows
  const out: T[] = []
  for (let i = 0; i < rows.length; i++) if (pred(rows[i])) out.push(rows[i])
  return out
}

/* ------------------------------ 排序 ------------------------------ */
const collator = new Intl.Collator('zh-Hans-CN', { numeric: true })
// eslint-disable-next-line no-control-regex
const NON_ASCII = /[^\x00-\x7f]/

/**
 * 稳定、多列、空值恒在最后的排序。
 * 为避免在比较器里反复取值，先把每个排序列"装饰"成一个平铺数组，
 * 然后只对下标数组排序，最后按下标重排行。
 * 纯 ASCII / 数字直接用 <，含中文时才走 Intl.Collator（约慢 5~10 倍）。
 */
export function sortRows<T>(
  rows: readonly T[],
  sorts: SortState[],
  cols: Map<string, ColumnDef>,
): readonly T[] {
  const n = rows.length
  const fns: Array<(i: number, j: number) => number> = []

  for (const s of sorts) {
    const def = cols.get(s.key)
    if (!def || !def.sortable) continue
    const dir = s.order === 'asc' ? 1 : -1

    if (typeof def.sortable === 'function') {
      const cmp = def.sortable
      fns.push((i, j) => dir * cmp(rows[i], rows[j]))
      continue
    }

    const get = createAccessor(def.dataIndex ?? def.key)
    const vals = new Array<unknown>(n)
    let useCollator = false
    for (let i = 0; i < n; i++) {
      let v = get(rows[i])
      if (v === '' || v === undefined) v = null
      if (v !== null && typeof v !== 'number' && typeof v !== 'boolean') {
        v = v instanceof Date ? v.getTime() : String(v)
        if (!useCollator && typeof v === 'string' && NON_ASCII.test(v)) useCollator = true
      }
      vals[i] = v
    }

    if (useCollator) {
      fns.push((i, j) => {
        const a = vals[i] as any
        const b = vals[j] as any
        if (a === b) return 0
        if (a === null) return 1
        if (b === null) return -1
        if (typeof a === 'string' && typeof b === 'string') return dir * collator.compare(a, b)
        return a < b ? -dir : dir
      })
    } else {
      fns.push((i, j) => {
        const a = vals[i] as any
        const b = vals[j] as any
        if (a === b) return 0
        if (a === null) return 1
        if (b === null) return -1
        return a < b ? -dir : dir
      })
    }
  }

  if (!fns.length) return rows

  const idx = new Array<number>(n)
  for (let i = 0; i < n; i++) idx[i] = i
  if (fns.length === 1) {
    idx.sort(fns[0])
  } else {
    idx.sort((i, j) => {
      for (let k = 0; k < fns.length; k++) {
        const r = fns[k](i, j)
        if (r !== 0) return r
      }
      return 0
    })
  }
  const out = new Array<T>(n)
  for (let i = 0; i < n; i++) out[i] = rows[idx[i]]
  return out
}
