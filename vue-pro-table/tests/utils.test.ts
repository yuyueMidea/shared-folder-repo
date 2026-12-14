import { describe, expect, it } from 'vitest'
import type { ColumnDef } from '@/components/DataTable/types'
import { aggregate } from '@/components/DataTable/utils/aggregate'
import { flattenLeaves, normalizeColumns, pruneTree, treeDepth } from '@/components/DataTable/utils/columns'
import { buildTreeView, flattenTree, walkTree } from '@/components/DataTable/utils/tree'
import { buildGroups, isGroupRow } from '@/components/DataTable/utils/group'
import { reorderByKey } from '@/components/DataTable/utils/reorder'

describe('列分组', () => {
  const cols: ColumnDef[] = [
    { key: 'id', title: 'ID' },
    { key: 'g1', title: '基本信息', fixed: 'left', children: [
      { key: 'name', title: '姓名', fixed: 'right' /* 子列的 fixed 应被忽略 */ },
      { key: 'sub', title: '子分组', children: [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }] },
    ] },
  ]
  it('fixed 只在最外层生效并向下继承', () => {
    const n = normalizeColumns(cols)
    expect(flattenLeaves(n).map((l) => [l.key, l.fixed])).toEqual([['id', undefined], ['name', 'left'], ['a', 'left'], ['b', 'left']])
  })
  it('深度与裁剪（整组隐藏时分组消失）', () => {
    const n = normalizeColumns(cols)
    expect(treeDepth(n)).toBe(3)
    const pruned = pruneTree(n, (l) => l.key === 'id' || l.key === 'a')
    expect(treeDepth(pruned)).toBe(3)
    expect(flattenLeaves(pruned).map((l) => l.key)).toEqual(['id', 'a'])
    expect(pruneTree(n, (l) => l.key === 'id').map((c) => c.key)).toEqual(['id'])
  })
})

describe('aggregate', () => {
  const rows = [{ v: 1.1 }, { v: 2.2 }, { v: null }, { v: '3' }, { v: 'x' }]
  const get = (r: any) => r.v
  it('忽略空值与非数字，并抹平浮点误差', () => {
    expect(aggregate(rows, get, 'sum')).toBe(6.3)
    expect(aggregate(rows, get, 'avg')).toBe(2.1)
    expect(aggregate(rows, get, 'min')).toBe(1.1)
    expect(aggregate(rows, get, 'max')).toBe(3)
    expect(aggregate(rows, get, 'count')).toBe(4)
    expect(aggregate([], get, 'avg')).toBeNull()
    expect(aggregate(rows, get, (rs) => rs.length)).toBe(5)
  })
})

describe('树', () => {
  const data = [
    { id: 1, n: 'b', children: [{ id: 11, n: 'x' }, { id: 12, n: 'a', children: [{ id: 121, n: 'deep' }] }] },
    { id: 2, n: 'a', children: [{ id: 21, n: 'y' }] },
    { id: 3, n: 'c' },
  ]
  const getChildren = (r: any) => r.children
  const keyOf = (r: any) => r.id
  it('无筛选无排序：零拷贝，使用原结构', () => {
    const v = buildTreeView(data, { getChildren, pred: null, sortFn: null })
    expect(v.roots).toBe(data)
    expect(v.childrenOf(data[0])).toBe(data[0].children)
  })
  it('先序展开 + 深度，仅展开被标记的节点', () => {
    const v = buildTreeView(data, { getChildren, pred: null, sortFn: null })
    const exp = new Set([1])
    const f = flattenTree(data, v.childrenOf, (r) => exp.has(keyOf(r)), (r) => !!r.children?.length)
    expect(f.rows.map(keyOf)).toEqual([1, 11, 12, 2, 3])
    expect(f.depths).toEqual([0, 1, 1, 0, 0])
    expect(f.hasKids).toEqual([true, false, true, true, false])
  })
  it('筛选：保留命中节点及其祖先路径', () => {
    const v = buildTreeView(data, { getChildren, pred: (r) => r.n === 'deep', sortFn: null })
    expect(v.roots.map(keyOf)).toEqual([1])
    expect(v.childrenOf(data[0])!.map(keyOf)).toEqual([12])
    expect(Array.from(walkTree(v.roots, v.childrenOf)).map(keyOf)).toEqual([1, 12, 121])
  })
  it('同级排序（每一层独立）', () => {
    const sortFn = (rows: readonly any[]) => [...rows].sort((a, b) => String(a.n).localeCompare(String(b.n)))
    const v = buildTreeView(data, { getChildren, pred: null, sortFn })
    expect(v.roots.map(keyOf)).toEqual([2, 1, 3])
    expect(v.childrenOf(data[0])!.map(keyOf)).toEqual([12, 11])
  })
})

describe('分组', () => {
  const rows = [
    { d: 'A', v: 1 }, { d: 'A', v: 2 }, { d: 'B', v: 10 }, { d: null, v: 5 },
  ]
  it('生成分组头 + 聚合；收起的分组只保留分组头', () => {
    const specs = [{ key: 'v', get: (r: any) => r.v, type: 'sum' as const }]
    const flat = buildGroups(rows, (r) => r.d, specs, new Set(['__group:B']))
    const groups = flat.filter(isGroupRow)
    expect(groups.map((g) => [g.label, g.count, g.aggs.v, g.collapsed])).toEqual([
      ['A', 2, 3, false], ['B', 1, 10, true], ['（空）', 1, 5, false],
    ])
    expect(flat.length).toBe(3 + 2 + 0 + 1)
  })
})

describe('reorderByKey', () => {
  const data = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]
  const k = (r: { id: number }) => r.id
  it('前 / 后插入且不修改原数组', () => {
    expect(reorderByKey(data, k, 1, 3, 'after').map(k)).toEqual([2, 3, 1, 4])
    expect(reorderByKey(data, k, 4, 2, 'before').map(k)).toEqual([1, 4, 2, 3])
    expect(data.map(k)).toEqual([1, 2, 3, 4])
  })
  it('非法输入返回原引用', () => {
    expect(reorderByKey(data, k, 1, 1, 'after')).toBe(data)
    expect(reorderByKey(data, k, 99, 1, 'after')).toBe(data)
  })
})
