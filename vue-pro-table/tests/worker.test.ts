import { describe, expect, it } from 'vitest'
import type { ColumnDef, FilterCondition, FilterState } from '@/components/DataTable/types'
import { filterRows, createAccessor, inferFilterType, sortRows } from '@/components/DataTable/utils/data'
import { colKey, extractColumn, extractForSort, SortWorkerClient, type WorkerLike } from '@/components/DataTable/utils/workerClient'
import { reprForFilter, runColumnar, toColData, type ColData } from '@/components/DataTable/utils/columnar'
import { createWorkerHost, type ToWorker } from '@/components/DataTable/utils/workerCore'
import { generateEmployees } from '@/demo/mock'
import { createColumns } from '@/demo/columns'

const cols = createColumns()
const colMap = new Map<string, ColumnDef>(cols.map((c) => [c.key, c]))
colMap.set('vip', { ...colMap.get('vip')!, sortable: true }) // 覆盖布尔列排序

/** 用 filterRows + sortRows（行式、已有测试保障）的结果作为"标准答案" */
function viaRows(rows: any[], filter: FilterState, sorts: Array<{ key: string; order: 'asc' | 'desc' }>) {
  return sortRows(filterRows(rows, filter, colMap), sorts, colMap)
}
/** 同样的输入走列式路径 */
function viaColumnar(rows: any[], filter: FilterState, sorts: Array<{ key: string; order: 'asc' | 'desc' }>) {
  const need = new Map<string, ColData>()
  const add = (ck: string, key: string, repr: 'sort' | 'num' | 'str' | 'day' | 'bool') => {
    if (need.has(ck)) return
    const def = colMap.get(key)!
    const get = createAccessor(def.dataIndex ?? def.key)
    const payload = repr === 'sort' ? extractForSort(rows, get) : extractColumn(rows, get, repr)
    need.set(ck, toColData(payload))
  }
  const conds = filter.conditions.map((c) => {
    const def = colMap.get(c.field)!
    const ftype = inferFilterType(def)
    const ck = colKey(c.field, reprForFilter(ftype))
    add(ck, c.field, reprForFilter(ftype))
    return { ck, ftype, op: c.operator, value: c.value }
  })
  const s = sorts.map((x) => {
    const ck = colKey(x.key, 'sort')
    add(ck, x.key, 'sort')
    return { ck, dir: (x.order === 'asc' ? 1 : -1) as 1 | -1 }
  })
  const { idx } = runColumnar(need, rows.length, { filter: conds.length ? { logic: filter.logic, conds } : null, sorts: s })
  return Array.from(idx, (i) => rows[i])
}

const cond = (field: string, operator: any, value: unknown, i = 0): FilterCondition => ({ id: String(i), field, operator, value })

describe('列式路径与行式路径结果一致', () => {
  const rows = generateEmployees(4000, 21)
  // 掺入空值 / 特殊值
  rows[3].name = '' as any
  rows[10].salary = null as any
  rows[11].createdAt = null as any
  const cases: Array<[string, FilterState, Array<{ key: string; order: 'asc' | 'desc' }>]> = [
    ['仅数字排序', { logic: 'and', conditions: [] }, [{ key: 'salary', order: 'desc' }]],
    ['中文排序', { logic: 'and', conditions: [] }, [{ key: 'name', order: 'asc' }]],
    ['多列排序', { logic: 'and', conditions: [] }, [{ key: 'department', order: 'asc' }, { key: 'salary', order: 'desc' }, { key: 'name', order: 'asc' }]],
    ['日期排序 + 布尔排序', { logic: 'and', conditions: [] }, [{ key: 'createdAt', order: 'asc' }, { key: 'vip', order: 'desc' }]],
    ['嵌套路径排序', { logic: 'and', conditions: [] }, [{ key: 'level', order: 'asc' }, { key: 'id', order: 'desc' }]],
    ['文本包含 + 数字比较（且）', { logic: 'and', conditions: [cond('name', 'contains', '王', 1), cond('salary', 'gt', 20000, 2)] }, [{ key: 'age', order: 'asc' }]],
    ['或条件', { logic: 'or', conditions: [cond('age', 'lt', 22, 1), cond('department', 'in', ['研发'], 2)] }, [{ key: 'id', order: 'desc' }]],
    ['日期介于 + 布尔', { logic: 'and', conditions: [cond('createdAt', 'between', ['2020-01-01', '2022-12-31'], 1), cond('vip', 'is', true, 2)] }, []],
    ['空值判断', { logic: 'and', conditions: [cond('salary', 'isEmpty', '', 1)] }, []],
    ['下拉不属于 + 开头是', { logic: 'and', conditions: [cond('status', 'notIn', ['disabled'], 1), cond('email', 'startsWith', 'user12', 2)] }, [{ key: 'email', order: 'asc' }]],
    ['无条件无排序', { logic: 'and', conditions: [] }, []],
  ]
  for (const [name, filter, sorts] of cases) {
    it(name, () => {
      const a = viaRows(rows, filter, sorts)
      const b = viaColumnar(rows, filter, sorts)
      expect(b.length).toBe(a.length)
      expect(b.map((r) => r.id)).toEqual(a.map((r) => r.id))
    })
  }
})

describe('Worker 宿主与客户端', () => {
  /** 进程内假 Worker：模拟结构化克隆（structuredClone）与异步投递，走与真实 Worker 相同的宿主逻辑 */
  function fakeWorker(): WorkerLike & { log: string[] } {
    const w: any = { onmessage: null, onerror: null, log: [] as string[] }
    const host = createWorkerHost((msg, transfer) => {
      setTimeout(() => w.onmessage?.({ data: structuredClone(msg, { transfer }) }), 0)
    })
    w.postMessage = (m: ToWorker, transfer: Transferable[] = []) => {
      w.log.push(m.t)
      const copy = structuredClone(m, { transfer })
      queueMicrotask(() => host(copy))
    }
    w.terminate = () => {}
    return w
  }
  const rows = generateEmployees(3000, 4)
  const req = (stamp: number, sortKey: string, dir: 1 | -1 = 1) => {
    const def = colMap.get(sortKey)!
    const ck = colKey(sortKey, 'sort')
    return {
      stamp, n: rows.length,
      needs: [{ ck, extract: () => extractForSort(rows, createAccessor(def.dataIndex ?? def.key)) }],
      spec: { filter: null, sorts: [{ ck, dir }] },
    }
  }

  it('端到端：结果与行式排序一致；列只发送一次', async () => {
    const w = fakeWorker()
    const client = new SortWorkerClient(() => w)
    const r1 = await client.run(req(1, 'name'))
    const expected = sortRows(rows, [{ key: 'name', order: 'asc' }], colMap)
    expect(Array.from(r1.idx, (i) => rows[i].id)).toEqual(expected.map((r) => r.id))
    await client.run(req(1, 'name', -1))
    expect(w.log.filter((t) => t === 'cols').length).toBe(1) // 第二次不再发送列
    expect(w.log.filter((t) => t === 'data').length).toBe(1)
    await client.run(req(2, 'name')) // 数据集变化：重新发送
    expect(w.log.filter((t) => t === 'cols').length).toBe(2)
    client.dispose()
  })

  it('invalidate：被修改的列会重新发送', async () => {
    const w = fakeWorker()
    const client = new SortWorkerClient(() => w)
    await client.run(req(1, 'age'))
    client.invalidate(['age'])
    await client.run(req(1, 'age'))
    expect(w.log.filter((t) => t === 'cols').length).toBe(2)
  })

  it('连续多次请求：过期的被跳过，最新的得到结果', async () => {
    const w = fakeWorker()
    const client = new SortWorkerClient(() => w)
    const p1 = client.run(req(1, 'name'))
    const p2 = client.run(req(1, 'age'))
    const p3 = client.run(req(1, 'salary', -1))
    await expect(p1).rejects.toThrow('skipped')
    await expect(p2).rejects.toThrow('skipped')
    const r3 = await p3
    const expected = sortRows(rows, [{ key: 'salary', order: 'desc' }], colMap)
    expect(Array.from(r3.idx, (i) => rows[i].id)).toEqual(expected.map((r) => r.id))
  })

  it('Worker 不可用时 available 为 false；运行报错会 reject', async () => {
    expect(new SortWorkerClient(() => null).available).toBe(false)
    await expect(new SortWorkerClient(() => null).run(req(1, 'name'))).rejects.toThrow()
    const client = new SortWorkerClient(() => fakeWorker())
    const bad = { stamp: 1, n: 3, needs: [], spec: { filter: null, sorts: [{ ck: 'nope|num', dir: 1 as const }] } }
    await expect(client.run(bad)).rejects.toThrow('缺少列')
  })
})
