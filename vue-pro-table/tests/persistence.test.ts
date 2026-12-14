import { describe, expect, it } from 'vitest'
import type { TableState } from '@/components/DataTable/types'
import {
  createHttpAdapter, createLocalViewStore, parseState, parseUrlState, reconcileState, serializeUrlState, stableStringify,
} from '@/components/DataTable/composables/persistence'

const base = (over: Partial<TableState> = {}): TableState => ({
  format: 2, schemaVersion: 1, columns: ['a', 'b', 'c'], leaves: ['a', 'b', 'c'], updatedAt: 1, ...over,
})
const cur = (o: Partial<Parameters<typeof reconcileState>[1]> = {}) => ({ version: 1, topKeys: ['a', 'b', 'c'], leafKeys: ['a', 'b', 'c'], ...o })

describe('parseState', () => {
  it('兼容第一版数据，丢弃脏数据', () => {
    const s = parseState(JSON.stringify({ version: 1, widths: { a: 100, b: -1, c: 'x' }, sorts: [{ key: 'a', order: 'asc' }, { key: 1 }], hidden: 1 }))!
    expect(s.schemaVersion).toBe(1)
    expect(s.widths).toEqual({ a: 100 })
    expect(s.sorts).toEqual([{ key: 'a', order: 'asc' }])
  })
  it('非法 JSON / 未知格式返回 null', () => {
    expect(parseState('{oops')).toBeNull()
    expect(parseState(JSON.stringify({ format: 9 }))).toBeNull()
    expect(parseState(null)).toBeNull()
  })
})

describe('reconcileState：列集合变化', () => {
  it('新增的列按相对位置插入 order，删除的列清理所有引用', () => {
    const saved = base({
      order: ['c', 'a', 'b'], widths: { a: 100, b: 200, c: 300 }, visibility: { b: false },
      sorts: [{ key: 'b', order: 'asc' }, { key: 'zzz', order: 'desc' }],
      filter: { logic: 'and', conditions: [{ id: '1', field: 'b', operator: 'equals', value: 1 }, { id: '2', field: 'zzz', operator: 'equals', value: 1 }] },
      groupBy: 'zzz',
    })
    // 当前定义：a, b, NEW, c（b 与 c 之间新增 NEW）；zzz 本就不在定义里
    const { state, report } = reconcileState(saved, cur({ topKeys: ['a', 'b', 'new', 'c'], leafKeys: ['a', 'b', 'new', 'c'] }))
    expect(state!.order).toEqual(['c', 'a', 'b', 'new']) // 紧跟在它的前驱 b 之后
    expect(state!.sorts).toEqual([{ key: 'b', order: 'asc' }])
    expect(state!.filter!.conditions.map((c) => c.field)).toEqual(['b'])
    expect(state!.groupBy).toBeNull()
    expect(report).toMatchObject({ addedColumns: ['new'], removedColumns: [], droppedSorts: 1, droppedFilters: 1 })
  })
  it('删除列后清理 widths / visibility / order', () => {
    const saved = base({ order: ['a', 'b', 'c'], widths: { a: 1, c: 3 }, visibility: { c: false } })
    const { state, report } = reconcileState(saved, cur({ topKeys: ['a', 'b'], leafKeys: ['a', 'b'] }))
    expect(state!.order).toEqual(['a', 'b'])
    expect(state!.widths).toEqual({ a: 1 })
    expect(state!.visibility).toEqual({})
    expect(report.removedColumns).toEqual(['c'])
  })
})

describe('reconcileState：版本迁移与改名', () => {
  it('依次执行迁移函数；列改名（aliases）保留用户设置', () => {
    const saved = base({ schemaVersion: 1, widths: { oldName: 180 }, leaves: ['oldName', 'b', 'c'], columns: ['oldName', 'b', 'c'], order: ['c', 'oldName', 'b'] })
    const { state, report } = reconcileState(saved, {
      version: 3, topKeys: ['a', 'b', 'c'], leafKeys: ['a', 'b', 'c'], aliases: { oldName: 'a' },
      migrations: {
        1: (s) => ({ ...s, pageSize: 100 }), // v1 → v2
        2: (s) => ({ ...s, widths: { ...s.widths, b: 90 } }), // v2 → v3
      },
    })
    expect(state!.schemaVersion).toBe(3)
    expect(state!.widths).toEqual({ a: 180, b: 90 })
    expect(state!.order).toEqual(['c', 'a', 'b'])
    expect(state!.pageSize).toBe(100)
    expect(report.migrated).toBe(true)
    expect(report.addedColumns).toEqual([])
  })
  it('版本回退（保存的比当前新）或迁移函数返回 null 时丢弃', () => {
    expect(reconcileState(base({ schemaVersion: 5 }), cur({ version: 2 })).state).toBeNull()
    expect(reconcileState(base(), cur({ version: 2, migrations: { 1: () => null } })).state).toBeNull()
  })
})

describe('URL 状态', () => {
  const filter = { logic: 'or' as const, conditions: [{ id: 'x', field: 'name', operator: 'contains' as const, value: '王&=' }] }
  it('序列化只包含非默认值，且可往返', () => {
    const q = serializeUrlState({ page: 3, pageSize: 100, sorts: [{ key: 'a:b', order: 'desc' }], filter, groupBy: 'dept' }, { pageSize: 50 })
    expect(Object.keys(q).sort()).toEqual(['dt_filter', 'dt_group', 'dt_page', 'dt_size', 'dt_sort'])
    expect(serializeUrlState({ page: 1, pageSize: 50, sorts: [], filter: { logic: 'and', conditions: [] }, groupBy: null }, { pageSize: 50 })).toEqual({})
    const back = parseUrlState(new URLSearchParams(q))
    expect(back.page).toBe(3)
    expect(back.pageSize).toBe(100)
    expect(back.sorts).toEqual([{ key: 'a:b', order: 'desc' }])
    expect(back.filter!.logic).toBe('or')
    expect(back.filter!.conditions[0]).toMatchObject({ field: 'name', operator: 'contains', value: '王&=' })
    expect(back.groupBy).toBe('dept')
  })
  it('容错：手写错误的参数被忽略', () => {
    const r = parseUrlState(new URLSearchParams('dt_page=-2&dt_size=abc&dt_sort=a:up,b:asc&dt_filter={bad'))
    expect(r.page).toBeUndefined()
    expect(r.pageSize).toBeUndefined()
    expect(r.sorts).toEqual([{ key: 'b', order: 'asc' }])
    expect(r.filter).toBeUndefined()
  })
  it('自定义前缀', () => {
    expect(Object.keys(serializeUrlState({ page: 2, pageSize: 50, sorts: [], filter: { logic: 'and', conditions: [] }, groupBy: null }, { pageSize: 50 }, { prefix: 'u_' }))).toEqual(['u_page'])
  })
})

describe('适配器与视图存储', () => {
  it('stableStringify 与键顺序无关', () => {
    expect(stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(stableStringify({ a: [2, { c: 2, d: 1 }], b: 1 }))
  })
  it('HTTP 适配器：404 视为无数据，PUT 写入，失败抛错', async () => {
    const calls: Array<[string, string]> = []
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push([init?.method ?? 'GET', url])
      if (url.endsWith('missing')) return new Response('', { status: 404 })
      if (url.endsWith('boom')) return new Response('', { status: 500 })
      return new Response('{"ok":1}', { status: 200 })
    }) as unknown as typeof fetch
    const a = createHttpAdapter({ url: (k) => `/api/${k}`, fetchFn })
    expect(await a.load('missing')).toBeNull()
    expect(await a.load('x')).toBe('{"ok":1}')
    await a.save('x', '{}')
    await expect(a.save('boom', '{}')).rejects.toThrow('500')
    expect(calls).toContainEqual(['PUT', '/api/x'])
  })
  it('本地视图存储：默认视图唯一', async () => {
    const mem = new Map<string, string>()
    const store = createLocalViewStore('t', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) })
    const st = base()
    await store.save({ id: '1', name: 'A', state: st, isDefault: true, updatedAt: 1 })
    await store.save({ id: '2', name: 'B', state: st, isDefault: true, updatedAt: 2 })
    expect((await store.list()).map((v) => [v.id, !!v.isDefault])).toEqual([['1', false], ['2', true]])
    await store.remove('1')
    expect((await store.list()).map((v) => v.id)).toEqual(['2'])
  })
})
