/**
 * 数据管线基准（Node 环境）：npm run bench
 * 只测量与渲染无关的 筛选 / 排序 开销，用于回归对比。
 */
import { filterRows, sortRows } from '../src/components/DataTable/utils/data'
import { generateEmployees } from '../src/demo/mock'
import type { ColumnDef, FilterState } from '../src/components/DataTable/types'

const cols: ColumnDef[] = [
  { key: 'name', title: '姓名', sortable: true },
  { key: 'salary', title: '月薪', sortable: true, filterType: 'number' },
  { key: 'department', title: '部门', sortable: true },
  { key: 'email', title: '邮箱', sortable: true },
  { key: 'createdAt', title: '入职', sortable: true, filterType: 'date' },
]
const map = new Map(cols.map((c) => [c.key, c]))

function time<T>(fn: () => T, runs = 5): { ms: number; result: T } {
  let best = Infinity
  let result!: T
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    result = fn()
    best = Math.min(best, performance.now() - t)
  }
  return { ms: best, result }
}

const filter: FilterState = {
  logic: 'and',
  conditions: [
    { id: '1', field: 'salary', operator: 'gt', value: 20000 },
    { id: '2', field: 'name', operator: 'contains', value: '王' },
    { id: '3', field: 'createdAt', operator: 'after', value: '2022-01-01' },
  ],
}

const rows: Array<Record<string, string | number>> = []
for (const n of [100_000, 500_000]) {
  const g = time(() => generateEmployees(n), 1)
  const data = g.result
  rows.push({
    行数: n,
    '生成(ms)': Math.round(g.ms),
    '3 条件筛选(ms)': Math.round(time(() => filterRows(data, filter, map)).ms),
    '数字排序(ms)': Math.round(time(() => sortRows(data, [{ key: 'salary', order: 'asc' }], map)).ms),
    'ASCII 字符串排序(ms)': Math.round(time(() => sortRows(data, [{ key: 'email', order: 'asc' }], map)).ms),
    '中文排序(Collator)(ms)': Math.round(time(() => sortRows(data, [{ key: 'name', order: 'asc' }], map), 3).ms),
    '3 列排序(ms)': Math.round(
      time(() => sortRows(data, [{ key: 'department', order: 'asc' }, { key: 'salary', order: 'desc' }, { key: 'email', order: 'asc' }], map), 3).ms,
    ),
  })
}
console.table(rows)
