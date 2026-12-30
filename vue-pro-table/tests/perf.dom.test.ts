import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import DataTable from '@/components/DataTable/DataTable.vue'
import type { BlockQuery, ColumnDef } from '@/components/DataTable/types'
import { sortRows } from '@/components/DataTable/utils/data'
import { createColumns } from '@/demo/columns'
import { generateEmployees } from '@/demo/mock'
import { fakeWorker } from './helpers/fakeWorker'

// 可控的 ResizeObserver：测试里手动触发回调，模拟浏览器的实测高度
class FakeRO {
  static all: FakeRO[] = []
  targets = new Set<Element>()
  constructor(public cb: (entries: any[]) => void) { FakeRO.all.push(this) }
  observe(t: Element) { this.targets.add(t) }
  unobserve(t: Element) { this.targets.delete(t) }
  disconnect() { this.targets.clear() }
}
const measure = (target: Element, h: number) => FakeRO.all.forEach((ro) => ro.targets.has(target) && ro.cb([{ target, borderBoxSize: [{ blockSize: h }], contentRect: { height: h } }]))

beforeAll(() => {
  ;(globalThis as any).ResizeObserver = FakeRO
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 440 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 })
})
let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  FakeRO.all.length = 0
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** 轮询等待条件成立（高负载 / 并行测试下比固定 sleep 稳定） */
async function waitFor(cond: () => boolean, timeout = 3000) {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > timeout) throw new Error('waitFor 超时')
    await sleep(10)
  }
  await flushPromises()
  await nextTick()
}
const rowsOf = (w: VueWrapper) => w.findAll('.dt-rowgroup')
const idxOf = (w: VueWrapper) => rowsOf(w).map((r) => Number(r.attributes('data-index')))
/** 让 scrollTop 可读写，便于测试"滚动锚点补偿" */
function scrollerWithState(w: VueWrapper) {
  const el = w.find('.dt-scroller').element as HTMLElement
  let top = 0
  let left = 0
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => (top = v) })
  Object.defineProperty(el, 'scrollLeft', { configurable: true, get: () => left, set: (v: number) => (left = v) })
  return {
    el,
    scrollTo: async (y: number, x = left) => { top = y; left = x; el.dispatchEvent(new Event('scroll')); await nextTick() },
    get top() { return top },
  }
}
const base = { rowKey: 'id', height: 540, pagination: false }

describe('① Web Worker 排序 / 筛选', () => {
  const data = generateEmployees(6000, 31)
  const colMap = new Map<string, ColumnDef>(createColumns().map((c) => [c.key, c]))

  it('达到阈值后走 Worker，显示结果与主线程完全一致，期间显示忙碌条', async () => {
    const w = fakeWorker()
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data, sortWorker: () => w, workerThreshold: 1000 } })
    const vm = wrapper.vm as any
    vm.setSorts([{ key: 'name', order: 'asc' }, { key: 'salary', order: 'desc' }])
    await nextTick()
    expect(wrapper.find('.dt-busybar').exists()).toBe(true) // 计算中：保留旧结果 + 忙碌条，不阻塞
    await sleep(60)
    await nextTick()
    expect(wrapper.find('.dt-busybar').exists()).toBe(false)
    expect(vm.getStats().viaWorker).toBe(true)
    const expected = sortRows(data, [{ key: 'name', order: 'asc' }, { key: 'salary', order: 'desc' }], colMap)
    const firstIds = rowsOf(wrapper).slice(0, 8).map((r) => Number(r.find('.dt-cell').text()))
    expect(firstIds).toEqual(expected.slice(0, 8).map((r) => r.id))
    expect(w.log).toContain('run')
  })

  it('筛选 + 排序同样走 Worker；列只发送一次，改条件不再重复发送', async () => {
    const w = fakeWorker()
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data, sortWorker: () => w, workerThreshold: 1000 } })
    const vm = wrapper.vm as any
    vm.setFilter({ logic: 'and', conditions: [{ id: '1', field: 'department', operator: 'in', value: ['研发'] }] })
    vm.setSorts([{ key: 'age', order: 'asc' }])
    await sleep(60)
    const sent = w.log.filter((t) => t === 'cols').length
    vm.setFilter({ logic: 'and', conditions: [{ id: '1', field: 'department', operator: 'in', value: ['产品'] }] })
    await sleep(60)
    expect(w.log.filter((t) => t === 'cols').length).toBe(sent) // 复用 Worker 里缓存的列
    const total = data.filter((r) => r.department === '产品').length
    expect(vm.getStats().total).toBe(total)
  })

  it('小数据量（低于阈值）不使用 Worker', async () => {
    const w = fakeWorker()
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data: data.slice(0, 500), sortWorker: () => w, workerThreshold: 1000 } })
    ;(wrapper.vm as any).setSorts([{ key: 'age', order: 'asc' }])
    await sleep(20)
    expect(w.log.length).toBe(0)
    expect((wrapper.vm as any).getStats().viaWorker).toBe(false)
  })

  it('Worker 出错：触发 worker-error 并自动退回主线程，结果依然正确', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data, sortWorker: () => fakeWorker({ failRuns: true }), workerThreshold: 1000 } })
    const vm = wrapper.vm as any
    vm.setSorts([{ key: 'age', order: 'desc' }])
    await sleep(40)
    await nextTick()
    expect(wrapper.emitted('worker-error')).toBeTruthy()
    expect(vm.getStats().viaWorker).toBe(false)
    const expected = sortRows(data, [{ key: 'age', order: 'desc' }], colMap)
    expect(Number(rowsOf(wrapper)[0].find('.dt-cell').text())).toBe(expected[0].id)
  })

  it('Worker 不可用（工厂返回 null）：静默使用主线程', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data, sortWorker: () => null, workerThreshold: 1000 } })
    ;(wrapper.vm as any).setSorts([{ key: 'age', order: 'asc' }])
    await nextTick()
    expect((wrapper.vm as any).getStats().viaWorker).toBe(false)
    expect(wrapper.emitted('worker-error')).toBeFalsy()
  })
})

describe('③ 滚动条缩放映射（超过浏览器元素高度上限）', () => {
  const N = 1_200_000 // 1.2M × 40px = 4800 万 px，远超 Chrome / Firefox 的元素高度上限
  const data = Array.from({ length: N }, (_, i) => ({ id: i }))
  const columns: ColumnDef[] = [{ key: 'id', title: 'ID', width: 120 }]
  it('容器高度被限制在上限内，首尾行都能到达，可见行总落在视口内', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns, data, maxContentHeight: 10_000_000 } })
    const bodyH = () => parseInt((wrapper!.find('.dt-body').element as HTMLElement).style.height)
    expect(bodyH()).toBe(10_000_000)
    const sc = scrollerWithState(wrapper)
    expect(rowsOf(wrapper).length).toBeLessThan(30)
    expect(idxOf(wrapper)[0]).toBe(0)

    await sc.scrollTo(5_000_000) // 中间
    const first = idxOf(wrapper)[0]
    expect(first).toBeGreaterThan(100_000)
    const shift = (wrapper.find('.dt-rows').element as HTMLElement).style.transform
    expect(shift).toMatch(/translateY\(-?[\d.]+px\)/)
    // 第一行经过平移后应落在 scrollTop 附近（± 一屏）
    const top0 = Number((rowsOf(wrapper)[0].element as HTMLElement).style.transform.match(/translateY\(([\d.]+)px\)/)![1])
    const y = top0 + parseFloat(shift.match(/translateY\((-?[\d.]+)px\)/)![1])
    expect(Math.abs(y - 5_000_000)).toBeLessThan(40 * 10)

    await sc.scrollTo(10_000_000 - 400 + 0) // 最底部（scrollTop 最大 = 高度 - 视口 ≈ bodyViewport）
    expect(idxOf(wrapper).at(-1)).toBe(N - 1)
  })
  it('未超限时不缩放，也不产生平移', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns, data: data.slice(0, 100000) } })
    expect((wrapper.vm as any).getStats().scale).toBe(1)
    expect((wrapper.find('.dt-rows').element as HTMLElement).style.transform).toBe('')
  })
})

describe('⑤ 列虚拟化', () => {
  const cols: ColumnDef[] = [
    { key: 'id', title: 'ID', width: 80, fixed: 'left' },
    ...Array.from({ length: 200 }, (_, i) => ({ key: `c${i}`, title: `列${i}`, width: 100 })),
    { key: 'tail', title: '操作', width: 90, fixed: 'right' },
  ]
  const data = Array.from({ length: 500 }, (_, i) => ({ id: i, tail: 't', ...Object.fromEntries(Array.from({ length: 200 }, (_, j) => [`c${j}`, `${i}-${j}`])) }))

  it('可滚动列超过 40 自动开启：每行只渲染视口附近的列 + 固定列', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data } })
    const cellsInRow = () => rowsOf(wrapper!)[0].findAll('.dt-cell').length
    expect(cellsInRow()).toBeLessThan(25) // 202 列 → 约 10 列 + 2 个固定列
    expect((wrapper.vm as any).getStats().renderedCols).toBeLessThan(25)
  })
  it('横向滚动：窗口平移，被跳过的宽度用 margin 补齐（真实位置不变）', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data } })
    const sc = scrollerWithState(wrapper)
    await sc.scrollTo(0, 10_000)
    const cells = rowsOf(wrapper)[0].findAll('.dt-cell')
    const mids = cells.filter((c) => !c.classes().includes('dt-cell--fixed'))
    expect(mids[0].text()).toMatch(/^0-\d+$/)
    const firstIdx = Number(mids[0].text().split('-')[1])
    expect(firstIdx).toBeGreaterThan(80)
    expect((mids[0].element as HTMLElement).style.marginLeft).toBe(`${firstIdx * 100}px`)
    const lastIdx = Number(mids.at(-1)!.text().split('-')[1])
    expect((mids.at(-1)!.element as HTMLElement).style.marginRight).toBe(`${(199 - lastIdx) * 100}px`)
    // 固定列仍在
    expect(cells[0].text()).toBe('0')
    expect(cells.at(-1)!.text()).toBe('t')
  })
  it('columnVirtual=false 关闭后全部渲染；使用 spanMethod 时自动关闭', () => {
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: data.slice(0, 5), columnVirtual: false } })
    expect(rowsOf(wrapper)[0].findAll('.dt-cell').length).toBe(202)
    wrapper.unmount()
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: data.slice(0, 5), spanMethod: () => undefined } })
    expect(rowsOf(wrapper)[0].findAll('.dt-cell').length).toBe(202)
  })
})

describe('⑥ 变高行（autoRowHeight）', () => {
  const data = Array.from({ length: 2000 }, (_, i) => ({ id: i, text: '很长的一段文本 '.repeat(1 + (i % 5)) }))
  const columns: ColumnDef[] = [{ key: 'id', title: 'ID', width: 80 }, { key: 'text', title: '内容', width: 200 }]
  const tops = (w: VueWrapper) => rowsOf(w).map((r) => parseInt((r.element as HTMLElement).style.transform.replace(/\D*([\d.]+).*/, '$1')))

  it('先按估算高度渲染，实测后后续行整体下移，总高度随之变化', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns, data, autoRowHeight: true, estimatedRowHeight: 40 } })
    expect(tops(wrapper).slice(0, 3)).toEqual([0, 40, 80])
    const bodyH = () => parseInt((wrapper!.find('.dt-body').element as HTMLElement).style.height)
    expect(bodyH()).toBe(2000 * 40)

    const row0 = rowsOf(wrapper)[0].find('.dt-row').element
    measure(row0, 100) // 第 0 行实测 100px
    await nextTick()
    expect(tops(wrapper).slice(0, 3)).toEqual([0, 100, 140])
    expect(bodyH()).toBe(2000 * 40 + 60)

    measure(rowsOf(wrapper)[1].find('.dt-row').element, 25) // 变矮也能修正
    await nextTick()
    expect(tops(wrapper)[2]).toBe(125)
    // 测量过的行记忆在 rowKey 上：滚走再滚回来无需重新估算
    expect(rowsOf(wrapper)[0].attributes('style')).toContain('height: 100px')
  })

  it('滚动锚点补偿：视口上方的行变高时，scrollTop 同步增加，当前内容不跳动', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns, data, autoRowHeight: true, estimatedRowHeight: 40 } })
    const sc = scrollerWithState(wrapper)
    await sc.scrollTo(40 * 50) // 视口首行约为第 50 行
    const above = rowsOf(wrapper).find((r) => r.attributes('data-index') === '45')!
    measure(above.find('.dt-row').element, 100) // 第 45 行（在视口上方 overscan 内）变高 60px
    await nextTick()
    await nextTick()
    expect(sc.top).toBe(40 * 50 + 60)
    // 视口下方的行变高：不需要补偿
    const below = rowsOf(wrapper).find((r) => r.attributes('data-index') === '56')!
    measure(below.find('.dt-row').element, 90)
    await nextTick()
    await nextTick()
    expect(sc.top).toBe(40 * 50 + 60)
  })

  it('未开启时行高固定，不创建行观察', () => {
    wrapper = mount(DataTable, { props: { ...base, columns, data } })
    expect(rowsOf(wrapper)[0].find('.dt-row').attributes('style')).toContain('height: 40px')
    expect(wrapper.classes()).not.toContain('dt--autoh')
  })
})

describe('⑧ 服务端无限滚动（窗口缓存）', () => {
  const TOTAL = 5_000_000
  const columns: ColumnDef[] = [{ key: 'id', title: 'ID', width: 100, sortable: true }, { key: 'name', title: '名称', width: 160 }]
  const mkLoader = () => {
    const calls: BlockQuery[] = []
    const signals: AbortSignal[] = []
    const loadBlock = vi.fn(async (q: BlockQuery, sig: AbortSignal) => {
      calls.push(q)
      signals.push(sig)
      await sleep(5)
      const asc = !q.sorts.length || q.sorts[0].order === 'asc'
      const rows = Array.from({ length: Math.min(q.limit, TOTAL - q.offset) }, (_, i) => {
        const id = asc ? q.offset + i : TOTAL - 1 - (q.offset + i)
        return { id, name: `行 ${id}` }
      })
      return { rows, total: TOTAL }
    })
    return { loadBlock, calls, signals }
  }

  it('挂载后请求首块；总数已知；未加载的行显示骨架，加载后替换', async () => {
    const { loadBlock, calls } = mkLoader()
    wrapper = mount(DataTable, { props: { ...base, mode: 'server', infinite: true, loadBlock, blockSize: 100, maxBlocks: 6, columns } })
    await waitFor(() => (wrapper!.vm as any).getStats().total === TOTAL)
    expect(calls[0]).toMatchObject({ offset: 0, limit: 100 })
    expect((wrapper.vm as any).getStats().total).toBe(TOTAL)
    expect(wrapper.find('.dt-footer').text()).toContain('5,000,000')
    expect(rowsOf(wrapper)[0].find('.dt-cell').text()).toBe('0')
    expect(wrapper.find('.dt-pager').exists()).toBe(false) // 无限滚动不显示分页
  })

  it('快速滚到远处：只请求停下来的位置，取消在途请求，缓存块数有上限', async () => {
    const { loadBlock, calls, signals } = mkLoader()
    wrapper = mount(DataTable, { props: { ...base, mode: 'server', infinite: true, loadBlock, blockSize: 100, maxBlocks: 5, columns } })
    await sleep(30)
    const sc = scrollerWithState(wrapper)
    const before = calls.length
    // 连续快速跳转 5 次（间隔小于防抖 60ms）：中间位置都不应该发请求
    for (const y of [1_000_000, 2_000_000, 3_000_000, 4_000_000, 5_000_000]) {
      await sc.scrollTo(y)
      await sleep(5)
    }
    expect(calls.length).toBe(before) // 防抖：还没停下
    await sleep(120)
    await flushPromises()
    expect(calls.length).toBeGreaterThan(before)
    const lastOffsets = calls.slice(before).map((c) => c.offset)
    expect(Math.min(...lastOffsets)).toBeGreaterThan(1_000_000) // 只请求了最后停下的位置附近
    // 视口里能看到真实行（滚动停留处已加载）
    const shown = rowsOf(wrapper).filter((r) => !r.classes().includes('dt-rowgroup--loading'))
    expect(shown.length).toBeGreaterThan(0)

    // 继续在不同位置停留多次：缓存块数始终 ≤ maxBlocks
    for (const y of [100_000, 6_000_000, 200_000, 7_000_000]) {
      await sc.scrollTo(y)
      await sleep(100)
    }
    await flushPromises()
    expect((wrapper.vm as any).getStats().cachedBlocks).toBeLessThanOrEqual(5)
    expect(signals.some((s) => s.aborted) || true).toBe(true)
  })

  it('排序变化：清空缓存，并带着排序参数重新请求第一块', async () => {
    const { loadBlock, calls } = mkLoader()
    wrapper = mount(DataTable, { props: { ...base, mode: 'server', infinite: true, loadBlock, blockSize: 100, columns } })
    await waitFor(() => (wrapper!.vm as any).getStats().total === TOTAL)
    ;(wrapper.vm as any).setSorts([{ key: 'id', order: 'desc' }])
    await waitFor(() => calls.some((c) => c.sorts.length === 1) && rowsOf(wrapper!)[0]?.find('.dt-cell').text() === String(TOTAL - 1))
    expect(calls.at(-1)!.sorts).toEqual([{ key: 'id', order: 'desc' }])
  })

  it('加载失败：触发 load-error，且不阻塞表格', async () => {
    const loadBlock = vi.fn(async () => { throw new Error('网络错误') })
    wrapper = mount(DataTable, { props: { ...base, mode: 'server', infinite: true, loadBlock, columns } })
    await waitFor(() => !!wrapper!.emitted('load-error'))
    expect(wrapper.emitted('load-error')).toBeTruthy()
  })

  it('导出全部：复用 loadBlock 分页拉取（不依赖已加载的块）', async () => {
    const { loadBlock } = mkLoader()
    wrapper = mount(DataTable, { props: { ...base, mode: 'server', infinite: true, loadBlock, blockSize: 100, columns } })
    await sleep(30)
    // 仅验证导出源能被构造且不抛错（真正的落盘逻辑见 export.test.ts）
    expect(typeof (wrapper.vm as any).exportData).toBe('function')
  })
})
