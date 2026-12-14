import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, shallowRef } from 'vue'
import DataTable from '@/components/DataTable/DataTable.vue'
import type { ColumnDef, StorageLike, ViewStore } from '@/components/DataTable/types'
import { createLocalViewStore } from '@/components/DataTable/composables/persistence'
import { createColumns } from '@/demo/columns'
import { generateEmployees } from '@/demo/mock'

beforeAll(() => {
  ;(globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 440 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 })
})

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  window.history.replaceState(null, '', '/')
})

const memStorage = (): StorageLike & { map: Map<string, string> } => {
  const map = new Map<string, string>()
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const rowsOf = (w: VueWrapper) => w.findAll('.dt-rowgroup')
const scrollTo = async (w: VueWrapper, y: number) => {
  const el = w.find('.dt-scroller').element as HTMLElement
  Object.defineProperty(el, 'scrollTop', { configurable: true, value: y })
  el.dispatchEvent(new Event('scroll'))
  await nextTick()
}
const base = { rowKey: 'id', height: 540, pagination: false }
const N = 100_000
const data = shallowRef(generateEmployees(N))

describe('多级表头', () => {
  const columns: ColumnDef[] = [
    { key: 'id', title: 'ID', width: 80, fixed: 'left' },
    { key: 'g', title: '个人信息', children: [
      { key: 'name', title: '姓名', width: 100 },
      { key: 'job', title: '工作', children: [{ key: 'department', title: '部门', width: 100 }, { key: 'level', dataIndex: 'profile.level', title: '职级', width: 80 }] },
    ] },
    { key: 'salary', title: '月薪', width: 100 },
  ]
  it('按列树深度撑高表头；叶子纵向撑满；分组宽度 = 子列宽度之和', () => {
    wrapper = mount(DataTable, { props: { ...base, columns, data: data.value } })
    const header = wrapper.find('.dt-header').element as HTMLElement
    expect(header.style.height).toBe('120px') // 3 层 × 40
    const groups = wrapper.findAll('.dt-hgroup')
    expect(groups.length).toBe(2)
    expect((groups[0].element as HTMLElement).style.width).toBe('280px') // 100 + 100 + 80
    const id = wrapper.findAll('.dt-hcell').find((h) => h.text() === 'ID')!
    expect((id.element as HTMLElement).style.height).toBe('120px')
    const dept = wrapper.findAll('.dt-hcell').find((h) => h.text() === '部门')!
    expect((dept.element as HTMLElement).style.height).toBe('40px')
    expect(wrapper.find('.dt-cell').exists()).toBe(true)
  })
  it('分组里所有叶子都隐藏后，分组表头随之消失', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: columns.map((c) => (c.key === 'g' ? { ...c, children: c.children!.map((k) => (k.key === 'name' ? { ...k, hidden: true } : k)) } : c)), data: data.value } })
    expect(wrapper.findAll('.dt-hgroup').length).toBe(2) // 仍有 job 子分组
    const cols = createColumns()
    wrapper.unmount()
    wrapper = mount(DataTable, { props: { ...base, columns: [{ key: 'g', title: 'G', children: [{ key: 'name', title: '姓名', hidden: true }] }, cols[0]], data: data.value } })
    expect(wrapper.findAll('.dt-hgroup').length).toBe(0)
  })
})

describe('合计行', () => {
  it('10 万行合计 / 平均 / 计数', () => {
    const cols = createColumns().map((c) =>
      c.key === 'salary' ? { ...c, summary: 'sum' as const } : c.key === 'age' ? { ...c, summary: 'avg' as const } : c.key === 'name' ? { ...c, summary: 'count' as const } : c,
    )
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: data.value, summary: true } })
    const sum = data.value.reduce((s, r) => s + r.salary, 0)
    const text = wrapper.find('.dt-summary').text()
    expect(text).toContain('合计')
    expect(text).toContain(sum.toLocaleString(undefined, { maximumFractionDigits: 2 }))
    expect(text).toContain(N.toLocaleString()) // count
  })
  it('summary 合计随筛选结果变化；服务端合计可由 summaryData 覆盖', async () => {
    const cols = createColumns().map((c) => (c.key === 'salary' ? { ...c, summary: 'sum' as const } : c))
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: data.value.slice(0, 1000), summary: true } })
    const all = wrapper.find('.dt-summary').text()
    ;(wrapper.vm as any).setFilter({ logic: 'and', conditions: [{ id: '1', field: 'department', operator: 'in', value: ['研发'] }] })
    await nextTick()
    expect(wrapper.find('.dt-summary').text()).not.toBe(all)
    await wrapper.setProps({ summaryData: { salary: 999 } })
    expect(wrapper.find('.dt-summary').text()).toContain('999')
  })
})

describe('树形表格', () => {
  const tree = [
    { id: 1, name: '总部', children: [{ id: 11, name: '研发部', children: [{ id: 111, name: '前端组' }] }, { id: 12, name: '市场部' }] },
    { id: 2, name: '分公司', children: [{ id: 21, name: '销售部' }] },
    { id: 3, name: '独立部门' },
  ]
  const cols: ColumnDef[] = [{ key: 'name', title: '名称', width: 200 }, { key: 'id', title: 'ID', width: 80 }]
  const names = (w: VueWrapper) => rowsOf(w).map((r) => r.find('.dt-cell').text().replace('›', '').trim())

  it('默认只显示根节点，点击展开逐级显示，并按层级缩进', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: tree, tree: true, indent: 20 } })
    expect(names(wrapper)).toEqual(['总部', '分公司', '独立部门'])
    await wrapper.findAll('.dt-tree__btn')[0].trigger('click')
    expect(names(wrapper)).toEqual(['总部', '研发部', '市场部', '分公司', '独立部门'])
    await wrapper.findAll('.dt-tree__btn')[1].trigger('click') // 研发部
    const deep = rowsOf(wrapper)[2].find('.dt-tree').element as HTMLElement
    expect(deep.style.paddingLeft).toBe('40px')
  })
  it('筛选时自动展开命中路径', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: tree, tree: true } })
    ;(wrapper.vm as any).setFilter({ logic: 'and', conditions: [{ id: 'a', field: 'name', operator: 'contains', value: '前端' }] })
    await nextTick()
    expect(names(wrapper)).toEqual(['总部', '研发部', '前端组'])
  })
  it('defaultExpandAll；懒加载子节点', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: tree, tree: true, defaultExpandAll: true } })
    expect(rowsOf(wrapper).length).toBe(7)
    wrapper.unmount()
    const loadChildren = vi.fn(async () => [{ id: 91, name: '懒加载子项' }])
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: [{ id: 9, name: '远程节点', hasChildren: true }], tree: true, loadChildren } })
    await wrapper.find('.dt-tree__btn').trigger('click')
    await flushPromises()
    expect(loadChildren).toHaveBeenCalledOnce()
    expect(names(wrapper)).toEqual(['远程节点', '懒加载子项'])
  })
})

describe('行分组聚合', () => {
  it('按列分组：分组头带计数和聚合，可收起', async () => {
    const cols = createColumns().map((c) => (c.key === 'salary' ? { ...c, summary: 'sum' as const } : c.key === 'department' ? { ...c, groupable: true } : c))
    const small = data.value.slice(0, 2000)
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: small, groupBy: 'department' } })
    const heads = () => wrapper!.findAll('.dt-rowgroup--group')
    expect(heads().length).toBeGreaterThan(0)
    const dept = heads()[0].text()
    const expected = small.filter((r) => r.department === dept.split('（')[0].replace('›', '').trim())
    expect(dept).toContain(`（${expected.length.toLocaleString()}）`)
    expect(dept).toContain(expected.reduce((s, r) => s + r.salary, 0).toLocaleString())
    await heads()[0].find('.dt-tree__btn').trigger('click')
    expect((wrapper.vm as any).getStats().total).toBe(2000) // total 仍是数据条数
    expect(wrapper.find('.dt-toolbar select').exists()).toBe(true) // 分组下拉
  })
})

describe('单元格合并', () => {
  const cols = createColumns()
  const sorted = [...data.value.slice(0, 3000)].sort((a, b) => a.department.localeCompare(b.department, 'zh'))
  // 同部门的连续行纵向合并"部门"列；"姓名"列横向合并两格
  const spanMethod = ({ row, rowIndex, column }: any) => {
    if (column.key !== 'department') return
    const prev = sorted[rowIndex - 1]
    if (prev && prev.department === row.department) return { rowspan: 0, colspan: 1 }
    let n = 1
    while (sorted[rowIndex + n]?.department === row.department) n++
    return { rowspan: n, colspan: 1 }
  }
  it('起点行滚出视口后，合并格依然被渲染（向上回溯）', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: sorted, spanMethod, maxRowSpan: 600 } })
    const merged = () => wrapper!.findAll('.dt-cell--merged')
    expect(merged().length).toBeGreaterThan(0)
    const h = (merged()[0].element as HTMLElement).style.height
    expect(parseInt(h)).toBeGreaterThan(40)
    // 滚到第一个分组中部：起点行(0)已在视口之外，但它必须被回溯渲染
    await scrollTo(wrapper, 40 * 200)
    const idx = rowsOf(wrapper).map((r) => Number(r.attributes('data-index')))
    expect(Math.min(...idx)).toBeLessThan(200 - 6) // 比正常 overscan 更靠前
    expect(merged().length).toBeGreaterThan(0)
  })
  it('colspan=0 的格子不占位，colspan>1 的格子变宽', () => {
    const span = ({ column }: any) => (column.key === 'name' ? { colspan: 2 } : column.key === 'email' ? { colspan: 0 } : undefined)
    wrapper = mount(DataTable, { props: { ...base, columns: cols, data: sorted.slice(0, 20), spanMethod: span } })
    const cells = rowsOf(wrapper)[0].findAll('.dt-cell')
    const widthsPx = cells.map((c) => (c.element as HTMLElement).style.width)
    expect(widthsPx).toContain('340px') // 120 + 220
    expect(cells.length).toBe(createColumns().length - 1)
  })
})

describe('右键菜单', () => {
  it('内置菜单：复制单元格；自定义项触发事件', async () => {
    const write = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
    wrapper = mount(DataTable, {
      attachTo: document.body,
      props: { ...base, columns: createColumns(), data: data.value, contextMenu: ['copyCell', 'divider', { key: 'custom', label: '自定义' }] },
    })
    await rowsOf(wrapper)[0].findAll('.dt-cell')[1].trigger('contextmenu', { clientX: 10, clientY: 10 })
    const items = document.querySelectorAll('.dt-menu__item')
    expect([...items].map((i) => i.textContent)).toEqual(['复制单元格', '自定义'])
    ;(items[0] as HTMLElement).click()
    await nextTick()
    expect(write).toHaveBeenCalledWith(String(data.value[0].name))
    expect(document.querySelector('.dt-menu')).toBeNull()

    await rowsOf(wrapper)[0].findAll('.dt-cell')[0].trigger('contextmenu')
    ;(document.querySelectorAll('.dt-menu__item')[1] as HTMLElement).click()
    expect(wrapper.emitted('context-menu-action')!.at(-1)![0]).toMatchObject({ key: 'custom' })
  })
  it('未开启时不拦截浏览器原生菜单', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data: data.value } })
    const ev = new MouseEvent('contextmenu', { cancelable: true, bubbles: true })
    rowsOf(wrapper)[0].find('.dt-cell').element.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })
})

describe('行拖拽排序', () => {
  it('拖到目标行后半部分 → 触发 row-reorder，并给出移动后的下标', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data: data.value, rowDraggable: true } })
    const handle = rowsOf(wrapper)[0].find('.dt-drag-handle')
    handle.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientY: 60, button: 0 }))
    // y = 60 → 目标：40(表头) + 5 行 × 40 + 30 → 第 5 行的后半部分
    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 40 + 5 * 40 + 30 }))
    await sleep(60)
    expect(wrapper.find('.dt-drop-line').exists()).toBe(true)
    window.dispatchEvent(new MouseEvent('pointerup'))
    const p = wrapper.emitted('row-reorder')![0][0] as any
    expect(p).toMatchObject({ key: 1, targetKey: 6, position: 'after', fromIndex: 0, toIndex: 5 })
    await nextTick()
    expect(wrapper.find('.dt-drop-line').exists()).toBe(false)
  })
  it('排序后禁用拖拽手柄', async () => {
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data: data.value, rowDraggable: true } })
    ;(wrapper.vm as any).setSorts([{ key: 'age', order: 'asc' }])
    await nextTick()
    expect(wrapper.find('.dt-drag-handle').attributes('disabled')).toBeDefined()
  })
})

describe('持久化增强', () => {
  const small = () => data.value.slice(0, 500)

  it('本地存储：改变排序后写入，重新挂载时恢复', async () => {
    const st = memStorage()
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data: small(), persist: 't1', persistStorage: st } })
    ;(wrapper.vm as any).setSorts([{ key: 'age', order: 'desc' }])
    await sleep(400)
    const saved = JSON.parse(st.map.get('vdt:t1')!)
    expect(saved).toMatchObject({ format: 2, schemaVersion: 1, sorts: [{ key: 'age', order: 'desc' }] })
    wrapper.unmount()
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data: small(), persist: 't1', persistStorage: st } })
    expect((wrapper.vm as any).getQuery().sorts).toEqual([{ key: 'age', order: 'desc' }])
  })

  it('列集合变化：新增 / 删除列被迁移，并触发 state-migrated', async () => {
    const st = memStorage()
    const old = createColumns().filter((c) => c.key !== 'city')
    wrapper = mount(DataTable, { props: { ...base, columns: old, data: small(), persist: 't2', persistStorage: st } })
    ;(wrapper.vm as any).setSorts([{ key: 'age', order: 'asc' }])
    await sleep(400)
    wrapper.unmount()
    // 新版本：加回 city，删掉 age
    const next = createColumns().filter((c) => c.key !== 'age')
    wrapper = mount(DataTable, { props: { ...base, columns: next, data: small(), persist: 't2', persistStorage: st } })
    const report = wrapper.emitted('state-migrated')![0][0] as any
    expect(report.addedColumns).toEqual(['city'])
    expect(report.removedColumns).toEqual(['age'])
    expect(report.droppedSorts).toBe(1)
    expect((wrapper.vm as any).getQuery().sorts).toEqual([])
  })

  it('异步适配器（服务端存储）：首个 request 等恢复完成后再发出，且带着恢复的排序', async () => {
    const stored = JSON.stringify({ format: 2, schemaVersion: 1, columns: [], leaves: [], updatedAt: 1, sorts: [{ key: 'salary', order: 'desc' }], pageSize: 100 })
    const saves: string[] = []
    const adapter = { load: () => sleep(80).then(() => stored), save: async (_k: string, v: string) => void saves.push(v), remove: async () => {} }
    wrapper = mount(DataTable, { props: { ...base, mode: 'server', pagination: true, columns: createColumns(), data: [], total: 0, persist: 'srv', persistAdapter: adapter } })
    expect(wrapper.emitted('request')).toBeUndefined() // 还在恢复
    expect(wrapper.find('.dt-loading').exists()).toBe(true)
    await sleep(160)
    await flushPromises()
    const reqs = wrapper.emitted('request')!
    expect(reqs.length).toBe(1)
    expect(reqs[0][0]).toMatchObject({ sorts: [{ key: 'salary', order: 'desc' }], pageSize: 100 })
    expect(wrapper.find('.dt-loading').exists()).toBe(false)
  })

  it('适配器保存失败：通过 persist-error 事件上报，不影响表格', async () => {
    const adapter = { load: () => null, save: () => Promise.reject(new Error('quota')), remove: () => {} }
    wrapper = mount(DataTable, { props: { ...base, columns: createColumns(), data: small(), persist: 'err', persistAdapter: adapter } })
    ;(wrapper.vm as any).setSorts([{ key: 'age', order: 'asc' }])
    await sleep(400)
    expect(wrapper.emitted('persist-error')![0][0]).toBeInstanceOf(Error)
    expect(rowsOf(wrapper).length).toBeGreaterThan(0)
  })

  it('跨标签页同步：另一个实例的排序变化会同步过来', async () => {
    if (typeof BroadcastChannel === 'undefined') return
    const st1 = memStorage()
    const a = mount(DataTable, { props: { ...base, columns: createColumns(), data: small(), persist: 'x', persistStorage: st1, persistSync: true } })
    const b = mount(DataTable, { props: { ...base, columns: createColumns(), data: small(), persist: 'x', persistStorage: memStorage(), persistSync: true } })
    ;(a.vm as any).setSorts([{ key: 'salary', order: 'desc' }])
    await sleep(500)
    expect((b.vm as any).getQuery().sorts).toEqual([{ key: 'salary', order: 'desc' }])
    expect(b.emitted('state-sync')).toBeTruthy()
    a.unmount()
    b.unmount()
  })

  it('URL 同步：状态写入地址栏，且 URL 优先于已保存的状态', async () => {
    window.history.replaceState(null, '', '/?dt_sort=name:asc&dt_size=100')
    const st = memStorage()
    st.map.set('vdt:u', JSON.stringify({ format: 2, schemaVersion: 1, columns: [], leaves: [], updatedAt: 1, sorts: [{ key: 'age', order: 'desc' }], pageSize: 20 }))
    wrapper = mount(DataTable, { props: { ...base, pagination: true, columns: createColumns(), data: small(), persist: 'u', persistStorage: st, urlSync: true } })
    expect((wrapper.vm as any).getQuery()).toMatchObject({ sorts: [{ key: 'name', order: 'asc' }], pageSize: 100 })
    await nextTick() // 初始化恢复期间不回写 URL；之后的用户操作才同步
    ;(wrapper.vm as any).setSorts([{ key: 'salary', order: 'desc' }])
    await nextTick()
    expect(new URLSearchParams(window.location.search).get('dt_sort')).toBe('salary:desc')
  })

  it('命名视图：保存、应用、设为默认；默认视图在初始化时自动应用', async () => {
    const mem = memStorage()
    const viewStore: ViewStore = createLocalViewStore('v', mem)
    wrapper = mount(DataTable, { attachTo: document.body, props: { ...base, columns: createColumns(), data: small(), viewStore } })
    await flushPromises()
    ;(wrapper.vm as any).setSorts([{ key: 'age', order: 'asc' }])
    await nextTick()
    const btns = wrapper.findAll('.dt-toolbar .dt-btn')
    const viewBtn = btns.find((b) => b.text().startsWith('视图'))!
    await viewBtn.trigger('click')
    await wrapper.find('.dt-pop--views input').setValue('按年龄')
    await wrapper.findAll('.dt-pop--views .dt-btn').find((b) => b.text() === '保存为新视图')!.trigger('click')
    await flushPromises()
    const list = await viewStore.list()
    expect(list.length).toBe(1)
    expect(list[0]).toMatchObject({ name: '按年龄', isDefault: true })
    expect(list[0].state.sorts).toEqual([{ key: 'age', order: 'asc' }])
    wrapper.unmount()

    // 新实例：没有任何已保存状态 → 自动套用默认视图
    wrapper = mount(DataTable, { attachTo: document.body, props: { ...base, columns: createColumns(), data: small(), viewStore } })
    await flushPromises()
    expect((wrapper.vm as any).getQuery().sorts).toEqual([{ key: 'age', order: 'asc' }])
  })
})
