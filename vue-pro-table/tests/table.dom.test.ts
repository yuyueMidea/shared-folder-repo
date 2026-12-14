import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, shallowRef } from 'vue'
import DataTable from '@/components/DataTable/DataTable.vue'
import { createColumns } from '@/demo/columns'
import { generateEmployees } from '@/demo/mock'

beforeAll(() => {
  // jsdom 没有布局：补齐 ResizeObserver 与尺寸
  ;(globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 440 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 })
})

let wrapper: VueWrapper | null = null
afterEach(() => wrapper?.unmount())

const N = 100_000
const data = shallowRef(generateEmployees(N))

function mountTable(extra: Record<string, unknown> = {}) {
  wrapper = mount(DataTable, {
    attachTo: document.body,
    props: { columns: createColumns(), data: data.value, rowKey: 'id', height: 540, pagination: false, ...extra },
  })
  return wrapper
}
async function scrollTo(w: VueWrapper, y: number) {
  const el = w.find('.dt-scroller').element as HTMLElement
  Object.defineProperty(el, 'scrollTop', { configurable: true, value: y })
  el.dispatchEvent(new Event('scroll'))
  await nextTick()
}
const rendered = (w: VueWrapper) => w.findAll('.dt-rowgroup')
const firstIndex = (w: VueWrapper) => Number(rendered(w)[0].attributes('data-index'))

describe('10 万行虚拟滚动', () => {
  it('只创建视口附近的行，而不是 10 万行', () => {
    const w = mountTable()
    const n = rendered(w).length
    expect(n).toBeGreaterThan(0)
    expect(n).toBeLessThan(30) // 400/40 ≈ 10 行可视 + 2×6 overscan
    expect(w.findAll('.dt-cell').length).toBeLessThan(30 * 20)
    // 撑开的总高度 = 行数 × 行高
    expect((w.find('.dt-body').element as HTMLElement).style.height).toBe(`${N * 40}px`)
  })

  it('滚动到中间 / 末尾时渲染对应窗口，且 DOM 数量保持恒定', async () => {
    const w = mountTable()
    await scrollTo(w, 2_000_000)
    expect(firstIndex(w)).toBe(50000 - 6)
    expect(rendered(w).length).toBeLessThan(30) // 滚动到哪里，DOM 数量都是常数级
    await scrollTo(w, 4_000_000)
    expect(Number(rendered(w).at(-1)!.attributes('data-index'))).toBe(N - 1)
  })

  it('关闭 virtual 时才会全量渲染（对照）', () => {
    const small = shallowRef(generateEmployees(500))
    wrapper = mount(DataTable, {
      props: { columns: createColumns(), data: small.value, rowKey: 'id', virtual: false, pagination: false },
    })
    expect(wrapper.findAll('.dt-rowgroup').length).toBe(500)
  })

  it('全选 10 万行：选择集正确，DOM 数量不变', async () => {
    const w = mountTable({ selectable: true })
    await w.find('.dt-header input[type=checkbox]').setValue(true)
    const events = w.emitted('selection-change')!
    const payload = events.at(-1)![0] as { count: number }
    expect(payload.count).toBe(N)
    expect(rendered(w).length).toBeLessThan(30)
  })

  it('展开行后高度模型随之变化，后续行整体下移', async () => {
    const w = mountTable({ expandable: true, expandedRowHeight: 100 })
    const tops = () => rendered(w).map((r) => (r.element as HTMLElement).style.transform)
    expect(tops()[2]).toBe('translateY(80px)')
    await w.findAll('.dt-expander')[0].trigger('click')
    expect(tops()[1]).toBe('translateY(140px)') // 第 0 行 40 + 展开 100
    expect((w.find('.dt-body').element as HTMLElement).style.height).toBe(`${N * 40 + 100}px`)
  })
})

describe('客户端管线', () => {
  it('点击表头排序 10 万行后第一行变化', async () => {
    const w = mountTable()
    const heads = w.findAll('.dt-hcell')
    const idHead = heads.find((h) => h.text() === 'ID')!
    await idHead.trigger('click') // asc
    await idHead.trigger('click') // desc
    expect(w.find('.dt-rowgroup .dt-cell').text()).toBe(String(N))
  })
})
