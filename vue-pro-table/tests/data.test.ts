import { describe, expect, it } from 'vitest'
import type { ColumnDef, FilterState } from '@/components/DataTable/types'
import { filterRows, sortRows } from '@/components/DataTable/utils/data'

const cols: ColumnDef[] = [
  { key: 'name', title: '姓名', sortable: true },
  { key: 'age', title: '年龄', sortable: true, filterType: 'number' },
  { key: 'dept', title: '部门', sortable: true, filterOptions: [{ label: 'A', value: 'A' }, { label: 'B', value: 'B' }] },
  { key: 'day', title: '日期', filterType: 'date' },
  { key: 'vip', title: 'VIP', filterType: 'boolean' },
  { key: 'lv', dataIndex: 'p.lv', title: '级别', sortable: true },
]
const map = new Map(cols.map((c) => [c.key, c]))
const rows = [
  { id: 1, name: '张三', age: 30, dept: 'A', day: '2024-01-10', vip: true, p: { lv: 2 } },
  { id: 2, name: '李四', age: 25, dept: 'B', day: '2024-02-10', vip: false, p: { lv: 1 } },
  { id: 3, name: '王五', age: null, dept: 'A', day: '2024-03-10', vip: false, p: { lv: 2 } },
  { id: 4, name: 'Alice', age: 25, dept: 'B', day: '2023-12-31', vip: true, p: { lv: 3 } },
]
const f = (logic: 'and' | 'or', ...c: Array<[string, any, unknown]>): FilterState => ({
  logic,
  conditions: c.map(([field, operator, value], i) => ({ id: String(i), field, operator, value })),
})
const ids = (r: readonly any[]) => r.map((x) => x.id)

describe('sortRows', () => {
  it('数字升降序，空值恒在最后', () => {
    expect(ids(sortRows(rows, [{ key: 'age', order: 'asc' }], map))).toEqual([2, 4, 1, 3])
    expect(ids(sortRows(rows, [{ key: 'age', order: 'desc' }], map))).toEqual([1, 2, 4, 3])
  })
  it('稳定排序 + 多列', () => {
    expect(ids(sortRows(rows, [{ key: 'age', order: 'asc' }, { key: 'name', order: 'desc' }], map))).toEqual([4, 2, 1, 3])
    const r = sortRows(rows, [{ key: 'dept', order: 'asc' }], map)
    expect(ids(r)).toEqual([1, 3, 2, 4]) // 同部门保持原有相对顺序
  })
  it('中文使用 Collator（拼音序，汉字在拉丁字母之前）', () => {
    const r = sortRows(rows, [{ key: 'name', order: 'asc' }], map)
    expect(r.map((x) => x.name)).toEqual(['李四', '王五', '张三', 'Alice'])
  })
  it('dataIndex 路径取值', () => {
    expect(ids(sortRows(rows, [{ key: 'lv', order: 'desc' }], map))[0]).toBe(4)
  })
  it('无排序列时返回原数组引用（零拷贝）', () => {
    expect(sortRows(rows, [], map)).toBe(rows)
    expect(sortRows(rows, [{ key: 'unknown', order: 'asc' }], map)).toBe(rows)
  })
})

describe('filterRows', () => {
  it('文本包含 / 数字比较', () => {
    expect(ids(filterRows(rows, f('and', ['name', 'contains', 'ali']), map))).toEqual([4])
    expect(ids(filterRows(rows, f('and', ['age', 'gte', 26]), map))).toEqual([1])
    expect(ids(filterRows(rows, f('and', ['age', 'between', [20, 28]]), map))).toEqual([2, 4])
  })
  it('AND / OR', () => {
    const c: Array<[string, any, unknown]> = [['dept', 'in', ['A']], ['age', 'lt', 28]]
    expect(ids(filterRows(rows, f('and', ...c), map))).toEqual([])
    expect(ids(filterRows(rows, f('or', ...c), map))).toEqual([1, 2, 3, 4])
  })
  it('日期（含 between）与布尔', () => {
    expect(ids(filterRows(rows, f('and', ['day', 'after', '2024-01-31']), map))).toEqual([2, 3])
    expect(ids(filterRows(rows, f('and', ['day', 'between', ['2024-01-01', '2024-02-28']]), map))).toEqual([1, 2])
    expect(ids(filterRows(rows, f('and', ['vip', 'is', true]), map))).toEqual([1, 4])
  })
  it('空值判断；未填值的条件被忽略', () => {
    expect(ids(filterRows(rows, f('and', ['age', 'isEmpty', '']), map))).toEqual([3])
    expect(filterRows(rows, f('and', ['name', 'contains', '']), map)).toBe(rows)
  })
})
