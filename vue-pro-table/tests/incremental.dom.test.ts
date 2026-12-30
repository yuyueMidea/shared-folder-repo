import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

// 统计 sortRows 被调用的次数：用来证明"增量重排"没有触发整表排序
const sortSpy = vi.hoisted(() => ({ calls: 0 }))
vi.mock('@/components/DataTable/utils/data', async (orig) => {
  const actual = await orig<typeof import('@/components/DataTable/utils/data')>()
  return { ...actual, sortRows: ((...a: Parameters<typeof actual.sortRows>) => (sortSpy.calls++, actual.sortRows(...a))) as typeof actual.sortRows }
})

import DataTable from '@/components/DataTable/DataTable.vue'
import { createColumns } from '@/demo/columns'
import { generateEmployees } from '@/demo/mock'

beforeAll(() => {
  ;(globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 440 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 })
})
let wrapper: VueWrapper | null = null
afterEach(() => wrapper?.unmount())
const firstIds = (w: VueWrapper, n = 6) => w.findAll('.dt-rowgroup').slice(0, n).map((r) => Number(r.find('.dt-cell').text()))

describe('⑥⑦ 增量重排', () => {
  const base = { rowKey: 'id', height: 540, pagination: false }

  it('编辑排序列：行被就地移动到新位置，不触发整表重排', async () => {
    const data = generateEmployees(5000, 5)
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data } })
    const vm = wrapper.vm as any
    vm.setSorts([{ key: 'age', order: 'asc' }])
    await nextTick()
    const calls = sortSpy.calls
    const ids = firstIds(wrapper)
    // 把当前最后一名的年龄改成最小 → 应移到最前
    const target = data.reduce((m, r) => (r.age > m.age ? r : m), data[0])
    target.age = 1
    vm.refresh(['age'], [target])
    await nextTick()
    expect(sortSpy.calls).toBe(calls) // 没有再次排序
    expect(firstIds(wrapper)[0]).toBe(target.id)
    expect(firstIds(wrapper).slice(1)).toEqual(ids.slice(0, 5))
  })

  it('不传 changedRows 时退回全量重算（结果同样正确）', async () => {
    const data = generateEmployees(2000, 6)
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data } })
    const vm = wrapper.vm as any
    vm.setSorts([{ key: 'age', order: 'asc' }])
    await nextTick()
    const calls = sortSpy.calls
    data[100].age = 0
    vm.refresh(['age'])
    await nextTick()
    expect(sortSpy.calls).toBe(calls + 1)
    expect(firstIds(wrapper)[0]).toBe(data[100].id)
  })

  it('编辑的列同时是筛选列：可能改变命中结果，必须全量重算', async () => {
    const data = generateEmployees(2000, 7)
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data } })
    const vm = wrapper.vm as any
    vm.setFilter({ logic: 'and', conditions: [{ id: '1', field: 'age', operator: 'lt', value: 30 }] })
    vm.setSorts([{ key: 'age', order: 'asc' }])
    await nextTick()
    const calls = sortSpy.calls
    const row = data.find((r) => r.age < 30)!
    row.age = 50 // 不再满足筛选
    vm.refresh(['age'], [row])
    await nextTick()
    expect(sortSpy.calls).toBe(calls + 1)
    expect(vm.getStats().total).toBe(data.filter((r) => r.age < 30).length)
  })

  it('新值含中文而该列原为纯 ASCII：需要 Collator，回退全量重算', async () => {
    const data = generateEmployees(1000, 8).map((r, i) => ({ ...r, email: `u${String(i).padStart(4, '0')}@x.com` }))
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data } })
    const vm = wrapper.vm as any
    vm.setSorts([{ key: 'email', order: 'asc' }])
    await nextTick()
    const calls = sortSpy.calls
    data[5].email = '中文邮箱@x.com'
    vm.refresh(['email'], [data[5]])
    await nextTick()
    expect(sortSpy.calls).toBe(calls + 1)
  })

  it('合计行与分页：就地重排后依然正确刷新', async () => {
    const data = generateEmployees(3000, 9)
    const cols = createColumns().map((c) => (c.key === 'salary' ? { ...c, summary: 'sum' as const } : c))
    wrapper = mount(DataTable, { props: { ...base, pagination: true, columns: cols, data, summary: true } })
    const vm = wrapper.vm as any
    vm.setSorts([{ key: 'age', order: 'asc' }])
    await nextTick()
    const row = data.reduce((m, r) => (r.age > m.age ? r : m), data[0])
    row.age = 1
    row.salary = 1_000_000
    vm.refresh(['age', 'salary'], [row])
    await nextTick()
    expect(firstIds(wrapper)[0]).toBe(row.id) // 分页的 slice 被重新计算
    const sum = data.reduce((s, r) => s + r.salary, 0)
    expect(wrapper.find('.dt-summary').text()).toContain(sum.toLocaleString())
  })
})
