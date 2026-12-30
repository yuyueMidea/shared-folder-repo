<script setup lang="ts">
import {
  computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, toRaw, triggerRef, useSlots, watch,
} from 'vue'
import type {
  BatchAction, BatchPayload, BlockLoader, CellContext, ColumnDef, ContextMenuContext, ContextMenuItem, ContextMenuSpec, EditPayload,
  EditorConfig, ExportRequest, FilterField, FilterState, GroupRow, HNode, LayoutColumn, MigrationReport, PersistAdapter,
  PersistField, RowKey, RowReorderPayload, SavedView, SelectionPayload, SortOrder, SortState, SpanMethod, StateMigration,
  StorageLike, TableQuery, TableState, UrlSyncOptions, ViewStore,
} from './types'
import {
  activeConditions, buildPredicate, buildSortMeta, createAccessor, filterRows, getSortMeta, inferFilterType, needsFullResort,
  normalizeSortValue, setByPath, setSortMeta, sortRows,
} from './utils/data'
import { HeightModel, buildOffsets, type HeightLike } from './utils/virtual'
import { makeRowComparator, repositionRow } from './utils/incremental'
import { SortWorkerClient, colKey, defaultWorkerFactory, extractColumn, extractForSort, type WorkerFactory } from './utils/workerClient'
import { reprForFilter, type ColumnarSpec } from './utils/columnar'
import { VarHeights } from './utils/varHeight'
import { BlockCache, createWindowRows } from './utils/blockCache'
import { computeScale, shiftFor, toBodyScroll, toScrollTop } from './utils/scale'
import { computeColumnWindow } from './utils/columnWindow'
import { flattenLeaves, isGroupDef, leavesOf, normalizeColumns, pruneTree, treeDepth } from './utils/columns'
import { aggregate, formatAggregate } from './utils/aggregate'
import { buildTreeView, flattenTree, walkTree } from './utils/tree'
import { buildGroups, isGroupRow, type AggSpec } from './utils/group'
import { chunked, createFileSink, defaultFilename, exportTo, type ExportColumn } from './utils/export'
import {
  PERSIST_FIELDS, createSyncChannel, defaultAdapter, fromStorage, parseState, parseUrlState, reconcileState,
  serializeUrlState, stableStringify, urlHasState, writeUrl, type SyncChannel,
} from './composables/persistence'
import { TABLE_CTX, type TableCtx } from './tableContext'
import RenderCell from './RenderCell'
import CellEditor from './CellEditor.vue'
import FilterPanel from './FilterPanel.vue'
import ColumnSettings from './ColumnSettings.vue'
import Pagination from './Pagination.vue'
import HeaderNode from './HeaderNode.vue'
import ContextMenu from './ContextMenu.vue'
import ExportMenu from './ExportMenu.vue'
import ViewManager from './ViewManager.vue'
import './style.css'

defineOptions({ name: 'DataTable' })

const props = withDefaults(
  defineProps<{
    columns: ColumnDef[]
    data?: any[]
    rowKey?: string | ((row: any) => RowKey)
    /** 组件总高度（虚拟滚动必须有确定高度） */
    height?: number | string
    rowHeight?: number
    headerHeight?: number
    /** 可视区上下各多渲染的行数，快速滚动时避免白屏 */
    overscan?: number
    virtual?: boolean
    /** client：组件内完成筛选/排序/分页；server：只发出 request 事件，由外部取数 */
    mode?: 'client' | 'server'
    loading?: boolean
    /** 服务端模式下的总条数 */
    total?: number
    pagination?: boolean
    pageSizes?: number[]
    selectable?: boolean
    rowSelectable?: (row: any) => boolean
    batchActions?: BatchAction[]
    expandable?: boolean
    rowExpandable?: (row: any) => boolean
    /** 展开区域的预估高度，渲染后会被 ResizeObserver 实测值替换 */
    expandedRowHeight?: number
    editMode?: 'cell' | 'row'
    /** 保存前钩子：返回 false 或抛错则保持编辑态（可在此调用接口） */
    beforeSave?: (payload: EditPayload) => boolean | void | Promise<boolean | void>
    multiSort?: boolean
    stripe?: boolean
    border?: boolean
    rowClass?: (row: any, index: number) => string | undefined
    autoRequest?: boolean
    showToolbar?: boolean
    emptyText?: string

    /* ---- 树形 ---- */
    tree?: boolean
    childrenKey?: string
    /** 懒加载时用来标记"有子节点但尚未加载" */
    hasChildrenKey?: string
    treeColumn?: string
    indent?: number
    defaultExpandAll?: boolean
    loadChildren?: (row: any) => Promise<any[]>

    /* ---- 合计行 / 分组 / 合并 ---- */
    summary?: boolean
    summaryLabel?: string
    /** all：筛选后的全部数据；page：仅当前页 */
    summaryScope?: 'all' | 'page'
    /** 服务端合计：{ 列key: 值 } */
    summaryData?: Record<string, unknown>
    groupLabelColumn?: string
    spanMethod?: SpanMethod
    /** 单元格纵向合并时最多向上回溯多少行（影响虚拟滚动下的正确性与性能） */
    maxRowSpan?: number

    /* ---- 拖拽 / 右键 / 导出 ---- */
    rowDraggable?: boolean
    /** true：内置菜单；数组：内置 key 与自定义项混排；函数：按上下文动态返回 */
    contextMenu?: boolean | ContextMenuSpec[] | ((ctx: ContextMenuContext) => ContextMenuSpec[])
    exportable?: boolean
    exportFilename?: string
    exportSheetName?: string
    exportPageSize?: number
    /** 服务端模式下"导出全部"：按页拉取数据，边拉边写 */
    exportLoader?: (query: TableQuery, signal: AbortSignal) => Promise<{ rows: any[]; total: number }>

    /* ---- 状态持久化 ---- */
    /** 持久化 key，不传则不持久化 */
    persist?: string
    persistInclude?: PersistField[]
    persistAdapter?: PersistAdapter
    /** 兼容：传入 Storage 对象 */
    persistStorage?: StorageLike
    /** 结构版本号：列定义发生不兼容变化时递增 */
    persistVersion?: number
    persistMigrations?: Record<number, StateMigration>
    /** 列改名映射：旧 key → 新 key */
    columnAliases?: Record<string, string>
    /** 跨标签页同步（BroadcastChannel） */
    persistSync?: boolean
    /** 把 页码 / 每页条数 / 排序 / 筛选 / 分组 同步到 URL */
    urlSync?: boolean | UrlSyncOptions
    viewStore?: ViewStore

    /* ---- 性能 / 超大数据 ---- */
    /** 排序 / 筛选放进 Web Worker：false 关闭；传函数可自定义 Worker 工厂 */
    sortWorker?: boolean | WorkerFactory
    /** 行数达到该值才使用 Worker（小数据量主线程更快） */
    workerThreshold?: number
    /** 内容总高度超过该值时启用滚动条缩放映射（避开浏览器元素高度上限） */
    maxContentHeight?: number
    /** 列虚拟化：undefined 为自动（可滚动列 ≥ 40 时开启） */
    columnVirtual?: boolean
    columnOverscan?: number
    /** 变高行：单元格文本换行，行高由 ResizeObserver 实测 */
    autoRowHeight?: boolean
    estimatedRowHeight?: number
    /** 服务端无限滚动：按块加载并缓存（需 mode="server" 与 loadBlock） */
    infinite?: boolean
    loadBlock?: BlockLoader
    blockSize?: number
    maxBlocks?: number
  }>(),
  {
    data: () => [],
    rowKey: 'id',
    height: 560,
    rowHeight: 40,
    headerHeight: 40,
    overscan: 6,
    virtual: true,
    mode: 'client',
    pagination: true,
    pageSizes: () => [20, 50, 100, 200],
    expandedRowHeight: 120,
    editMode: 'cell',
    multiSort: true,
    stripe: true,
    border: true,
    autoRequest: true,
    showToolbar: true,
    emptyText: '没有符合条件的数据',
    childrenKey: 'children',
    hasChildrenKey: 'hasChildren',
    indent: 20,
    summaryLabel: '合计',
    summaryScope: 'all',
    maxRowSpan: 30,
    contextMenu: false,
    exportFilename: 'export',
    exportPageSize: 2000,
    persistVersion: 1,
    columnVirtual: undefined,
    workerThreshold: 100000,
    maxContentHeight: 10_000_000,
    columnOverscan: 240,
    blockSize: 200,
    maxBlocks: 24,
  },
)

const emit = defineEmits<{
  (e: 'request', q: TableQuery): void
  (e: 'sort-change', sorts: SortState[]): void
  (e: 'filter-change', f: FilterState): void
  (e: 'page-change', p: { page: number; pageSize: number }): void
  (e: 'selection-change', p: SelectionPayload): void
  (e: 'batch-action', p: BatchPayload): void
  (e: 'expand-change', p: { key: RowKey; row: any; expanded: boolean }): void
  (e: 'tree-expand', p: { key: RowKey; row: any; expanded: boolean }): void
  (e: 'column-resize', p: { key: string; width: number }): void
  (e: 'edit-saved', p: EditPayload): void
  (e: 'row-click', p: { row: any; index: number; event: MouseEvent }): void
  (e: 'row-reorder', p: RowReorderPayload): void
  (e: 'context-menu-action', p: { key: string; ctx: ContextMenuContext }): void
  (e: 'export-done', p: { rows: number; bytes: number; truncated: boolean; filename: string; format: string }): void
  (e: 'export-error', err: unknown): void
  (e: 'persist-error', err: unknown): void
  (e: 'state-migrated', report: MigrationReport): void
  (e: 'state-sync'): void
  (e: 'view-change', v: SavedView | null): void
  (e: 'worker-error', err: unknown): void
  (e: 'load-error', err: unknown): void
}>()

const page = defineModel<number>('page', { default: 1 })
const pageSize = defineModel<number>('pageSize', { default: 50 })
const groupBy = defineModel<string | null>('groupBy', { default: null })
const defaultPageSize = pageSize.value
const slots = useSlots()

/* =========================================================================
 * 基础状态
 * ========================================================================= */
const keyOf = (row: any): RowKey =>
  row.__group === true || row.__loading === true ? row.key : typeof props.rowKey === 'function' ? props.rowKey(row) : row[props.rowKey]

const scrollerRef = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const scrollLeft = ref(0)
const viewportH = ref(typeof props.height === 'number' ? Math.max(200, props.height - 120) : 480)
const viewportW = ref(1000)

/** 数据被"原地修改"后需要手动触发的两个版本号 */
const processVersion = ref(0) // 影响筛选 / 排序 / 树结构
const renderVersion = ref(0) // 仅影响渲染

const widths = reactive<Record<string, number>>({})
const visibility = reactive<Record<string, boolean>>({})
const order = ref<string[]>([])
const sorts = ref<SortState[]>([])
const filterApplied = ref<FilterState>({ logic: 'and', conditions: [] })
const activeViewId = ref<string | null>(null)
const restoring = ref(false)

/* =========================================================================
 * 列树：分组 / 可见性 / 顺序
 * ========================================================================= */
const normalized = computed(() => normalizeColumns(props.columns))
const leafDefs = computed(() => flattenLeaves(normalized.value))
const colMap = computed(() => new Map(leafDefs.value.map((c) => [c.key, c])))
const hasGroups = computed(() => normalized.value.some(isGroupDef))

const orderedTop = computed<ColumnDef[]>(() => {
  const map = new Map(normalized.value.map((c) => [c.key, c]))
  const seen = new Set<string>()
  const out: ColumnDef[] = []
  for (const k of order.value) {
    const c = map.get(k)
    if (c && !seen.has(k)) {
      out.push(c)
      seen.add(k)
    }
  }
  for (const c of normalized.value) if (!seen.has(c.key)) out.push(c) // 动态新增的列自动追加
  return out
})

const isVisible = (c: ColumnDef) => c.hideable === false || (visibility[c.key] ?? !c.hidden)
const visibleTop = computed<ColumnDef[]>(() => {
  const t = pruneTree(orderedTop.value, isVisible)
  // 固定列归位：左固定 → 普通 → 右固定（稳定）
  return [...t.filter((c) => c.fixed === 'left'), ...t.filter((c) => !c.fixed), ...t.filter((c) => c.fixed === 'right')]
})
const dataDefs = computed(() => flattenLeaves(visibleTop.value))
const headerDepth = computed(() => Math.max(1, treeDepth(visibleTop.value)))
const headerTotalHeight = computed(() => headerDepth.value * props.headerHeight)

const filterFields = computed<FilterField[]>(() =>
  leafDefs.value
    .filter((c) => c.filterType !== false)
    .map((c) => ({ key: c.key, title: c.title, type: inferFilterType(c), options: c.filterOptions })),
)
const groupableDefs = computed(() => leafDefs.value.filter((c) => c.groupable))
const groupDef = computed(() => (!props.tree && groupBy.value ? colMap.value.get(groupBy.value) : undefined))
const isServer = computed(() => props.mode === 'server')
const pageOn = computed(() => props.pagination && !props.infinite)

/* =========================================================================
 * 数据管线：filter → sort → paginate → (tree 展开 | 分组)
 * ========================================================================= */
const perf = { filterMs: 0, sortMs: 0 }

const rawData = computed<readonly any[]>(() => {
  processVersion.value
  const src = props.data
  void src.length // 对深响应式数组建立 length 依赖
  return toRaw(src) // 大数组绕过 Proxy，避免 10 万次 get 陷阱
})

/* ---- 树 ---- */
const lazyChildren = new Map<RowKey, any[]>()
const lazyVersion = ref(0)
const treeToggled = shallowRef<Set<RowKey>>(new Set()) // defaultExpandAll 时表示"被收起"的节点
const treeLoading = shallowRef<Set<RowKey>>(new Set())
const getChildren = (row: any): readonly any[] | undefined => lazyChildren.get(keyOf(row)) ?? row[props.childrenKey]
const filterActive = computed(() => activeConditions(filterApplied.value).length > 0)

const treeView = computed(() => {
  if (!props.tree) return null
  lazyVersion.value
  const t = performance.now()
  const pred = isServer.value ? null : buildPredicate(filterApplied.value, colMap.value)
  const sortFn = isServer.value || !sorts.value.length ? null : (rows: readonly any[]) => sortRows(rows, sorts.value, colMap.value)
  const v = buildTreeView(rawData.value, { getChildren, pred, sortFn })
  perf.filterMs = performance.now() - t
  return v
})

const filtered = computed<readonly any[]>(() => {
  processVersion.value // 无筛选时返回的是同一个数组引用；必须显式依赖版本号，原地编辑后才会失效重算
  if (props.tree) return treeView.value!.roots
  if (isServer.value) return rawData.value
  const t = performance.now()
  const out = filterRows(rawData.value, filterApplied.value, colMap.value)
  perf.filterMs = performance.now() - t
  return out
})

// 分组时先按分组列排序（分组列没有 sortable 也要能排）
const sortSpec = computed<SortState[]>(() => {
  const g = groupDef.value
  return g ? [{ key: g.key, order: 'asc' }, ...sorts.value.filter((s) => s.key !== g.key)] : sorts.value
})
const sortCols = computed(() => {
  const g = groupDef.value
  if (!g || g.sortable) return colMap.value
  const m = new Map(colMap.value)
  m.set(g.key, { ...g, sortable: true })
  return m
})

/* ---- Web Worker：排序 / 筛选 ---- */
const needsWork = computed(() => filterActive.value || sortSpec.value.some((x) => !!sortCols.value.get(x.key)?.sortable))
const workerBroken = ref(false)
const workerRows = shallowRef<readonly any[] | null>(null)
const computing = ref(false)
const patchVersion = ref(0)
let workerClient: SortWorkerClient | null = null
const getClient = () =>
  (workerClient ??= new SortWorkerClient(typeof props.sortWorker === 'function' ? props.sortWorker : defaultWorkerFactory))

const viaWorker = computed(() => {
  if (!needsWork.value || props.sortWorker === false || workerBroken.value) return false
  if (props.mode !== 'client' || props.tree || props.infinite) return false
  if (rawData.value.length < props.workerThreshold) return false
  if (sortSpec.value.some((x) => typeof sortCols.value.get(x.key)?.sortable === 'function')) return false // 自定义比较器无法跨线程
  return getClient().available
})

const dataIds = new WeakMap<object, number>()
let dataIdSeq = 0
const dataIdOf = (a: object) => dataIds.get(a) ?? (dataIds.set(a, ++dataIdSeq), dataIdSeq)
let lastRows: readonly any[] | null = null
let lastLen = -1
let stampSeq = 0
const stampFor = (rows: readonly any[]) => {
  if (rows !== lastRows || rows.length !== lastLen) {
    lastRows = rows
    lastLen = rows.length
    stampSeq++
  }
  return stampSeq
}

const workerKey = computed<string | null>(() =>
  viaWorker.value
    ? `${dataIdOf(rawData.value)}|${rawData.value.length}|${processVersion.value}|${stableStringify([sortSpec.value, activeConditions(filterApplied.value), filterApplied.value.logic])}`
    : null,
)
let reqSeq = 0
async function runWorker() {
  const seq = ++reqSeq
  computing.value = true
  const rows = rawData.value
  try {
    const needs = new Map<string, () => ReturnType<typeof extractColumn>>()
    const spec: ColumnarSpec = { filter: null, sorts: [] }
    const conds: NonNullable<ColumnarSpec['filter']>['conds'] = []
    for (const c of activeConditions(filterApplied.value)) {
      const def = colMap.value.get(c.field)
      if (!def) continue
      const ftype = inferFilterType(def)
      const repr = reprForFilter(ftype)
      const ck = colKey(def.key, repr)
      const get = createAccessor(def.dataIndex ?? def.key)
      needs.set(ck, () => extractColumn(rows, get, repr))
      conds.push({ ck, ftype, op: c.operator, value: c.value })
    }
    if (conds.length) spec.filter = { logic: filterApplied.value.logic, conds }
    const used: Array<{ key: string; dir: 1 | -1; get: (row: any) => unknown }> = []
    for (const x of sortSpec.value) {
      const def = sortCols.value.get(x.key)
      if (!def?.sortable) continue
      const ck = colKey(def.key, 'sort')
      const acc = createAccessor(def.dataIndex ?? def.key)
      needs.set(ck, () => extractForSort(rows, acc))
      const dir: 1 | -1 = x.order === 'asc' ? 1 : -1
      spec.sorts.push({ ck, dir })
      used.push({ key: def.key, dir, get: (row) => normalizeSortValue(acc(row)) })
    }
    const res = await getClient().run({
      stamp: stampFor(rows), n: rows.length,
      needs: [...needs].map(([ck, extract]) => ({ ck, extract })), spec,
    })
    if (seq !== reqSeq) return
    const idx = res.idx
    const out = new Array<any>(idx.length)
    for (let i = 0; i < idx.length; i++) out[i] = rows[idx[i]]
    setSortMeta(out, buildSortMeta(used, res.meta.collator))
    perf.sortMs = res.ms
    workerRows.value = out
  } catch (e) {
    if (seq !== reqSeq) return
    if (e instanceof Error && (e.message === 'skipped' || e.message === 'stale dataset')) return // 被更新的请求取代
    workerBroken.value = true // 退回主线程路径
    emit('worker-error', e)
  } finally {
    if (seq === reqSeq) computing.value = false
  }
}
watch(
  workerKey,
  (k) => {
    if (k === null) {
      reqSeq++
      workerRows.value = null
      computing.value = false
    } else void runWorker()
  },
  { immediate: true },
)

const processed = computed<readonly any[]>(() => {
  processVersion.value
  if (props.tree || isServer.value) return filtered.value
  if (!needsWork.value) return rawData.value
  if (viaWorker.value) return workerRows.value ?? rawData.value // 计算期间保留上一次结果（stale-while-revalidate）
  const t = performance.now()
  const out = sortRows(filtered.value, sortSpec.value, sortCols.value)
  perf.sortMs = performance.now() - t
  return out
})

/* ---- 服务端无限滚动：块缓存 ---- */
const infCache = new BlockCache<any>(props.blockSize, props.maxBlocks)
const infTotal = ref(0)
const infVersion = ref(0)
const infPending = ref(0)
const infRows = createWindowRows(infCache, () => infTotal.value)

const totalCount = computed(() =>
  props.infinite ? infTotal.value : isServer.value ? (props.total ?? props.data.length) : processed.value.length,
)

const pagedRows = computed<readonly any[]>(() => {
  patchVersion.value
  const rows = processed.value
  if (isServer.value || !pageOn.value) return rows
  const start = (page.value - 1) * pageSize.value
  return rows.slice(start, start + pageSize.value)
})

const aggSpecs = computed<AggSpec[]>(() =>
  dataDefs.value.filter((d) => d.summary).map((d) => ({ key: d.key, get: createAccessor(d.dataIndex ?? d.key), type: d.summary! })),
)
const groupCollapsed = shallowRef<Set<string>>(new Set())

const isTreeExpanded = (key: RowKey) => (props.defaultExpandAll ? !treeToggled.value.has(key) : treeToggled.value.has(key))

interface DisplayModel {
  rows: any[]
  depths: number[] | null
  hasKids: boolean[] | null
}
const display = computed<DisplayModel>(() => {
  renderVersion.value // 原地编辑后需要重建分组 / 树的聚合与展开结果
  patchVersion.value
  if (props.infinite) {
    infVersion.value
    return { rows: infRows, depths: null, hasKids: null }
  }
  const rows = pagedRows.value
  if (props.tree) {
    const v = treeView.value!
    const force = filterActive.value // 筛选时自动展开命中路径
    treeToggled.value
    const hasKidsOf = (row: any) => (v.childrenOf(row)?.length ?? 0) > 0 || (row[props.hasChildrenKey] === true && !lazyChildren.has(keyOf(row)))
    return flattenTree(rows, v.childrenOf, (row) => force || isTreeExpanded(keyOf(row)), hasKidsOf)
  }
  const g = groupDef.value
  if (g) {
    return { rows: buildGroups(rows, createAccessor(g.dataIndex ?? g.key), aggSpecs.value, groupCollapsed.value), depths: null, hasKids: null }
  }
  return { rows: rows as any[], depths: null, hasKids: null }
})
const displayRows = computed(() => display.value.rows)

/* =========================================================================
 * 列布局（固定列 offset、宽度、flex）与多级表头
 * ========================================================================= */
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const widthOf = (d: ColumnDef) => clamp(widths[d.key] ?? d.width ?? 120, d.minWidth ?? 60, d.maxWidth ?? 800)
const hasEditable = computed(() => leafDefs.value.some((c) => !!c.editable))
const dragEnabled = computed(
  () => !!props.rowDraggable && !props.tree && !props.infinite && !groupDef.value && !sorts.value.length && !filterActive.value && scale.value.k === 1,
)

const layoutCols = computed<LayoutColumn[]>(() => {
  const defs = dataDefs.value
  const mk = (
    key: string, kind: LayoutColumn['kind'], width: number, fixed?: 'left' | 'right', def?: ColumnDef, title?: string,
  ): LayoutColumn => ({
    key, kind, width, fixed, def, title, style: {}, cls: [], idx: -1,
    align: def?.align ?? (kind === 'data' ? 'left' : 'center'),
  })

  const cols: LayoutColumn[] = []
  if (props.rowDraggable) cols.push(mk('__drag', 'drag', 36, 'left'))
  if (props.selectable) cols.push(mk('__select', 'select', 48, 'left'))
  if (props.expandable) cols.push(mk('__expand', 'expand', 44, 'left'))
  for (const d of defs) if (d.fixed === 'left') cols.push(mk(d.key, 'data', widthOf(d), 'left', d))
  for (const d of defs) if (!d.fixed) cols.push(mk(d.key, 'data', widthOf(d), undefined, d))
  for (const d of defs) if (d.fixed === 'right') cols.push(mk(d.key, 'data', widthOf(d), 'right', d))
  if (props.editMode === 'row' && hasEditable.value) cols.push(mk('__actions', 'actions', 150, 'right', undefined, '操作'))

  let l = 0
  let lastLeft = -1
  cols.forEach((c, i) => {
    if (c.fixed === 'left') {
      c.style.left = `${l}px`
      l += c.width
      lastLeft = i
    }
  })
  let r = 0
  let firstRight = -1
  for (let i = cols.length - 1; i >= 0; i--) {
    const c = cols[i]
    if (c.fixed === 'right') {
      c.style.right = `${r}px`
      r += c.width
      firstRight = i
    }
  }
  let flexIdx = -1
  let di = 0
  cols.forEach((c, i) => {
    if (c.kind === 'data') c.idx = di++
    if (!c.fixed && c.kind === 'data') flexIdx = i
  })

  cols.forEach((c, i) => {
    c.style.width = `${c.width}px`
    c.style.flex = i === flexIdx ? `1 0 ${c.width}px` : `0 0 ${c.width}px`
    if (c.fixed) c.cls.push('dt-cell--fixed')
    if (i === lastLeft) c.cls.push('dt-cell--left-last')
    if (i === firstRight) c.cls.push('dt-cell--right-first')
    if (c.align !== 'left') c.cls.push(`is-${c.align}`)
  })
  return cols
})

const totalWidth = computed(() => layoutCols.value.reduce((s, c) => s + c.width, 0))
const showLeftShadow = computed(() => scrollLeft.value > 0)
const showRightShadow = computed(() => totalWidth.value > viewportW.value && scrollLeft.value + viewportW.value < totalWidth.value - 1)

/** 表头树：每个最外层节点是一个纵向 flex 容器（分组标题 + 子列行），固定列 sticky 在容器上 */
const headerTree = computed<HNode[]>(() => {
  const cols = layoutCols.value
  const byKey = new Map(cols.map((c) => [c.key, c]))
  const nestedLeaf = (c: LayoutColumn, level: number): HNode => ({
    key: c.key, level, leaf: c,
    style: { width: c.style.width, flex: c.style.flex },
    cls: c.cls.filter((x) => x.startsWith('is-')),
  })
  const mkGroup = (d: ColumnDef, level: number, top: boolean): HNode => {
    const kids = d.children!.map((k) => (isGroupDef(k) ? mkGroup(k, level + 1, false) : nestedLeaf(byKey.get(k.key)!, level + 1)))
    const leaves = leavesOf(d).map((l) => byKey.get(l.key)!)
    const w = leaves.reduce((s, l) => s + l.width, 0)
    const grows = leaves.some((l) => l.style.flex?.startsWith('1'))
    const style: Record<string, string> = { width: `${w}px`, flex: grows ? `1 0 ${w}px` : `0 0 ${w}px` }
    const cls: string[] = []
    if (top && d.fixed) {
      cls.push('dt-cell--fixed')
      if (d.fixed === 'left') style.left = leaves[0].style.left
      else style.right = leaves[leaves.length - 1].style.right
      if (leaves.some((l) => l.cls.includes('dt-cell--left-last'))) cls.push('dt-cell--left-last')
      if (leaves.some((l) => l.cls.includes('dt-cell--right-first'))) cls.push('dt-cell--right-first')
    }
    return { key: d.key, level, title: d.title, children: kids, style, cls }
  }
  const out: HNode[] = []
  for (const c of cols) if (c.kind === 'drag' || c.kind === 'select' || c.kind === 'expand') out.push({ key: c.key, level: 0, leaf: c, style: c.style, cls: c.cls })
  for (const d of visibleTop.value) {
    out.push(isGroupDef(d) ? mkGroup(d, 0, true) : { key: d.key, level: 0, leaf: byKey.get(d.key)!, style: byKey.get(d.key)!.style, cls: byKey.get(d.key)!.cls })
  }
  for (const c of cols) if (c.kind === 'actions') out.push({ key: c.key, level: 0, leaf: c, style: c.style, cls: c.cls })
  return out
})

/* =========================================================================
 * 虚拟滚动
 *   height model（前缀和 / 等高）→ 二分定位 → 只渲染 [start, end)
 *   start / end 是两个"原始值 computed"：只有跨越行边界时才会变化，
 *   因此逐像素滚动不会触发组件重新渲染。
 * ========================================================================= */
const expandedKeys = shallowRef<Set<RowKey>>(new Set())
const heightCache = new Map<RowKey, number>()
const heightVersion = ref(0)

const autoOn = computed(() => !!props.autoRowHeight && !props.infinite)
const keyHeights = new Map<RowKey, number>() // 变高行：已实测的"主行"高度（按 rowKey 记忆，排序后依然有效）
let varStore: VarHeights | null = null
let varRows: readonly any[] | null = null
let varEx: Set<RowKey> | null = null

const model = computed<HeightLike>(() => {
  const rows = displayRows.value
  heightVersion.value
  const n = rows.length
  const ex = expandedKeys.value
  if (autoOn.value) {
    // 行集合 / 展开集合变化时重建一次（O(n)）；之后每次实测修正只做 O(log n) 的 Fenwick 更新
    if (!varStore || varRows !== rows || varStore.n !== n || varEx !== ex) {
      const est = props.estimatedRowHeight ?? props.rowHeight
      varStore = new VarHeights(n, (i) => {
        const k = keyOf(rows[i])
        return (keyHeights.get(k) ?? est) + (props.expandable && ex.has(k) ? (heightCache.get(k) ?? props.expandedRowHeight) : 0)
      })
      varRows = rows
      varEx = ex
    }
    return varStore.view()
  }
  if (!props.expandable || ex.size === 0) return new HeightModel(n, props.rowHeight)
  const base = props.rowHeight
  const offsets = buildOffsets(n, (i) => {
    const k = keyOf(rows[i])
    return ex.has(k) ? base + (heightCache.get(k) ?? props.expandedRowHeight) : base
  })
  return new HeightModel(n, base, offsets)
})

const summaryHeight = computed(() => (props.summary ? props.rowHeight : 0))
const bodyViewport = computed(() => Math.max(0, viewportH.value - headerTotalHeight.value - summaryHeight.value))

// 滚动条缩放映射：内容超过 maxContentHeight 时，scrollTop 按系数 k 映射成"真实"滚动位置
const scale = computed(() => computeScale(model.value.total, props.maxContentHeight, bodyViewport.value))
const bodyScroll = computed(() => toBodyScroll(scrollTop.value, scale.value.k))
const rowsStyle = computed(() => (scale.value.k === 1 ? undefined : { transform: `translateY(${shiftFor(scrollTop.value, scale.value.k)}px)` }))

const startIdx = computed(() => {
  if (!props.virtual) return 0
  return Math.max(0, model.value.indexAt(bodyScroll.value) - props.overscan)
})
const endIdx = computed(() => {
  const m = model.value
  if (!props.virtual) return m.count
  if (m.count === 0) return 0
  return Math.min(m.count, m.indexAt(bodyScroll.value + bodyViewport.value) + 1 + props.overscan)
})

/* ---- 列虚拟化：只渲染视口附近的"可滚动列"，固定列始终渲染 ---- */
const midCols = computed(() => layoutCols.value.filter((c) => !c.fixed && c.kind === 'data'))
const colVirtualOn = computed(() => !props.spanMethod && (props.columnVirtual ?? midCols.value.length >= 40))
const leftFixedW = computed(() => layoutCols.value.reduce((s, c) => (c.fixed === 'left' ? s + c.width : s), 0))
const colWin = computed(() =>
  colVirtualOn.value
    ? computeColumnWindow(midCols.value.map((c) => c.width), leftFixedW.value, scrollLeft.value, viewportW.value, props.columnOverscan)
    : null,
)
// 拆成原始值 computed：只有跨越列边界才会触发行重渲染
const colFirst = computed(() => colWin.value?.first ?? -1)
const colLast = computed(() => colWin.value?.last ?? -1)
const colSkipL = computed(() => colWin.value?.skipL ?? 0)
const colSkipR = computed(() => colWin.value?.skipR ?? 0)
const midIndex = computed(() => new Map(midCols.value.map((c, i) => [c.key, i])))
const renderCols = computed(() => {
  const cols = layoutCols.value
  if (!colVirtualOn.value) return cols.map((col, ci) => ({ col, ci }))
  const out: Array<{ col: LayoutColumn; ci: number }> = []
  let mi = -1
  cols.forEach((col, ci) => {
    if (!col.fixed && col.kind === 'data') {
      mi++
      if (mi < colFirst.value || mi > colLast.value) return
    }
    out.push({ col, ci })
  })
  return out
})

/* ---- 单元格合并 ---- */
interface Span {
  rowspan: number
  colspan: number
}
function callSpan(row: any, index: number, col: LayoutColumn): Span | null {
  if (!props.spanMethod || col.kind !== 'data' || !col.def || isGroupRow(row)) return null
  const res = props.spanMethod({ row, rowIndex: index, rows: display.value.rows, column: col.def, columnIndex: col.idx })
  if (!res) return null
  const rs = Array.isArray(res) ? res[0] : (res.rowspan ?? 1)
  const cs = Array.isArray(res) ? res[1] : (res.colspan ?? 1)
  if (rs === 1 && cs === 1) return null
  return { rowspan: Math.max(0, Math.floor(rs)), colspan: Math.max(0, Math.floor(cs)) }
}
/** 纵向合并的"起点行"可能已滚出可视区，向上回溯 maxRowSpan 行，把仍然覆盖可视区的起点行一并渲染 */
function extendStart(rows: readonly any[], s: number): number {
  if (!props.spanMethod || s === 0) return s
  const cols = layoutCols.value.filter((c) => c.kind === 'data')
  for (let i = Math.max(0, s - props.maxRowSpan); i < s; i++) {
    for (const c of cols) {
      const sp = callSpan(rows[i], i, c)
      if (sp && sp.rowspan > 1 && i + sp.rowspan > s) return i
    }
  }
  return s
}

interface VisibleRow {
  row: any
  key: RowKey
  index: number
  top: number
  height: number
  group: GroupRow | null
  loading: boolean
  depth: number
  hasKids: boolean
  spans: Array<Span | null> | null
  merged: boolean
}
const visibleRows = computed<VisibleRow[]>(() => {
  const d = display.value
  const rows = d.rows
  renderVersion.value
  const m = model.value
  const cols = layoutCols.value
  const e = Math.min(endIdx.value, rows.length)
  const s = extendStart(rows, startIdx.value)
  const out: VisibleRow[] = []
  for (let i = s; i < e; i++) {
    let row = rows[i]
    const loading = row === undefined // 无限滚动：该块尚未加载，渲染骨架占位
    if (loading) row = { __loading: true, key: `__ld:${i}` }
    const spans = props.spanMethod && !loading && !isGroupRow(row) ? cols.map((c) => callSpan(row, i, c)) : null
    out.push({
      row, key: keyOf(row), index: i, top: m.offsetOf(i), height: m.heightOf(i),
      loading,
      group: isGroupRow(row) ? row : null,
      depth: d.depths?.[i] ?? 0,
      hasKids: d.hasKids?.[i] ?? false,
      spans,
      merged: !!spans && spans.some((x) => !!x && x.rowspan > 1),
    })
  }
  return out
})

function cellStyle(r: VisibleRow, col: LayoutColumn, ci: number): Record<string, string> {
  let base = col.style
  if (colVirtualOn.value && !col.fixed && col.kind === 'data') {
    // 被跳过的列用首 / 尾可见列的 margin 补齐宽度，保证每个单元格的真实位置不变
    const mi = midIndex.value.get(col.key)
    if (mi === colFirst.value && colSkipL.value) base = { ...base, marginLeft: `${colSkipL.value}px` }
    if (mi === colLast.value && colSkipR.value) base = { ...base, marginRight: `${colSkipR.value}px` }
  }
  const sp = r.spans?.[ci]
  if (!sp) return base
  const st = { ...base }
  const cols = layoutCols.value
  if (sp.colspan > 1) {
    let w = 0
    for (let k = ci; k < Math.min(cols.length, ci + sp.colspan); k++) w += cols[k].width
    st.width = `${w}px`
    st.flex = `0 0 ${w}px`
  }
  if (sp.rowspan > 1) {
    const m = model.value
    st.height = `${m.offsetOf(Math.min(r.index + sp.rowspan, m.count)) - m.offsetOf(r.index)}px`
    st.alignSelf = 'flex-start'
  }
  return st
}

function onScroll(e: Event) {
  const el = e.target as HTMLElement
  scrollTop.value = el.scrollTop
  scrollLeft.value = el.scrollLeft
}
function measure() {
  const el = scrollerRef.value
  if (!el) return
  viewportH.value = el.clientHeight || viewportH.value // 隐藏（display:none）时保留旧值
  viewportW.value = el.clientWidth || viewportW.value
}
function scrollToTop() {
  scrollTop.value = 0
  nextTick(() => {
    if (scrollerRef.value) scrollerRef.value.scrollTop = 0
  })
}
function scrollToIndex(i: number) {
  const el = scrollerRef.value
  if (el) el.scrollTop = toScrollTop(model.value.offsetOf(clamp(i, 0, Math.max(0, model.value.count - 1))), scale.value.k)
}

/* ---- 展开行 ---- */
let expandObserver: ResizeObserver | null = null
function setExpandRef(el: unknown, key: RowKey, index: number) {
  if (!el || typeof ResizeObserver === 'undefined') return
  const node = el as HTMLElement & { __dtKey?: RowKey; __dtIdx?: number }
  node.__dtKey = key
  node.__dtIdx = index
  if (!expandObserver) {
    expandObserver = new ResizeObserver((entries) => {
      let dirty = false
      for (const entry of entries) {
        const t = entry.target as any
        const k = t.__dtKey as RowKey
        const h = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height)
        if (h > 0 && heightCache.get(k) !== h) {
          heightCache.set(k, h)
          dirty = true
          // 变高行模式：同步修正 Fenwick 里这一行的总高度
          const idx = t.__dtIdx as number
          if (autoOn.value && varStore && varRows && idx < varStore.n && keyOf(varRows[idx]) === k) {
            varStore.set(idx, (keyHeights.get(k) ?? props.estimatedRowHeight ?? props.rowHeight) + h)
          }
        }
      }
      if (dirty) heightVersion.value++
    })
  }
  expandObserver.observe(node) // 重复 observe 同一节点是无操作
}

/** 变高行：观察每个渲染中的主行，实测高度写入 Fenwick，并做滚动锚点补偿 */
let rowObserver: ResizeObserver | null = null
function setRowRef(el: unknown, r: { key: RowKey; index: number }) {
  if (!el || !autoOn.value || typeof ResizeObserver === 'undefined') return
  const node = el as HTMLElement & { __dtKey?: RowKey; __dtIdx?: number }
  node.__dtKey = r.key
  node.__dtIdx = r.index
  rowObserver ??= new ResizeObserver(onRowResize)
  rowObserver.observe(node)
}
function onRowResize(entries: ResizeObserverEntry[]) {
  const store = varStore
  if (!store || !varRows) return
  const anchor = model.value.indexAt(bodyScroll.value) // 视口首行：它之上的行高度变化会造成内容跳动
  let dirty = false
  let delta = 0
  for (const e of entries) {
    const node = e.target as any
    const key = node.__dtKey as RowKey
    const idx = node.__dtIdx as number
    const h = Math.ceil(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height)
    if (!(h > 0) || keyHeights.get(key) === h) continue
    keyHeights.set(key, h)
    if (idx < store.n && keyOf(varRows[idx]) === key) {
      const extra = props.expandable && expandedKeys.value.has(key) ? (heightCache.get(key) ?? props.expandedRowHeight) : 0
      const d = store.set(idx, h + extra)
      if (d) {
        dirty = true
        if (idx < anchor) delta += d
      }
    }
  }
  if (!dirty) return
  heightVersion.value++
  const el = scrollerRef.value
  if (delta && el) nextTick(() => (el.scrollTop += delta / scale.value.k)) // 滚动锚点补偿：上方行变高 / 变矮后，保持当前内容不动
}
const isExpanded = (key: RowKey) => expandedKeys.value.has(key)
const canExpand = (row: any) => (props.rowExpandable ? props.rowExpandable(row) : true)
function toggleExpand(row: any, key: RowKey) {
  const next = new Set(expandedKeys.value)
  const expanded = !next.has(key)
  if (expanded) next.add(key)
  else next.delete(key)
  expandedKeys.value = next
  emit('expand-change', { key, row, expanded })
}

/* ---- 树节点展开 / 懒加载 ---- */
async function toggleTree(row: any, key: RowKey) {
  const needLoad =
    !!props.loadChildren && row[props.hasChildrenKey] === true && !lazyChildren.has(key) && !(row[props.childrenKey]?.length)
  if (needLoad && !isTreeExpanded(key)) {
    treeLoading.value = new Set(treeLoading.value).add(key)
    try {
      lazyChildren.set(key, await props.loadChildren!(row))
      lazyVersion.value++
    } catch (err) {
      emit('export-error', err)
      return
    } finally {
      const n = new Set(treeLoading.value)
      n.delete(key)
      treeLoading.value = n
    }
  }
  const next = new Set(treeToggled.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  treeToggled.value = next
  emit('tree-expand', { key, row, expanded: isTreeExpanded(key) })
}
function setTreeExpanded(all: boolean) {
  if (props.defaultExpandAll === all) {
    treeToggled.value = new Set()
    return
  }
  const s = new Set<RowKey>()
  if (all && treeView.value) {
    for (const row of walkTree(treeView.value.roots, treeView.value.childrenOf)) {
      if ((treeView.value.childrenOf(row)?.length ?? 0) > 0) s.add(keyOf(row))
    }
  }
  treeToggled.value = s
}
const treeKey = computed(() => props.treeColumn ?? dataDefs.value[0]?.key)

/* ---- 分组 ---- */
const groupLabelKey = computed(
  () => props.groupLabelColumn ?? (dataDefs.value.find((d) => !d.fixed) ?? dataDefs.value[0])?.key,
)
function toggleGroup(g: GroupRow) {
  const next = new Set(groupCollapsed.value)
  if (next.has(g.key)) next.delete(g.key)
  else next.add(g.key)
  groupCollapsed.value = next
}
const groupAggText = (g: GroupRow, d: ColumnDef) => {
  const v = g.aggs[d.key]
  return d.summaryFormatter ? d.summaryFormatter(v) : formatAggregate(v)
}
function setGroupBy(key: string | null) {
  groupBy.value = key
  groupCollapsed.value = new Set()
  page.value = 1
  resetViewport()
  triggerRequest()
}

/* ---- 合计行 ---- */
const summaryLabelKey = computed(() => dataDefs.value.find((d) => !d.summary)?.key)
const summaryCells = computed<Record<string, string>>(() => {
  if (!props.summary) return {}
  renderVersion.value
  patchVersion.value
  const rows = props.summaryScope === 'page' || isServer.value ? (pagedRows.value as readonly any[]) : processed.value
  const out: Record<string, string> = {}
  for (const d of dataDefs.value) {
    if (!d.summary) continue
    const v =
      props.summaryData && d.key in props.summaryData
        ? props.summaryData[d.key]
        : aggregate(rows, createAccessor(d.dataIndex ?? d.key), d.summary)
    out[d.key] = d.summaryFormatter ? d.summaryFormatter(v) : formatAggregate(v)
  }
  return out
})

/* =========================================================================
 * 选择
 * ========================================================================= */
const selection = shallowRef(new Map<RowKey, any>())
const selectionCount = computed(() => selection.value.size)
const isSelected = (key: RowKey) => selection.value.has(key)
const canSelect = (row: any) => !isGroupRow(row) && (props.rowSelectable ? props.rowSelectable(row) : true)

function emitSelection() {
  const m = selection.value
  emit('selection-change', { count: m.size, keys: () => Array.from(m.keys()), rows: () => Array.from(m.values()) })
}
function toggleRow(row: any, key: RowKey, checked: boolean) {
  if (checked) selection.value.set(key, row)
  else selection.value.delete(key)
  triggerRef(selection)
  emitSelection()
}
const scopeRows = (): readonly any[] => (props.infinite ? infCache.loaded() : displayRows.value)
function toggleAll(checked: boolean) {
  const rows = scopeRows()
  const m = selection.value
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!canSelect(row)) continue
    if (checked) m.set(keyOf(row), row)
    else m.delete(keyOf(row))
  }
  triggerRef(selection)
  emitSelection()
}
const headerState = computed(() => {
  const m = selection.value
  if (m.size === 0) return { all: false, some: false }
  infVersion.value
  const rows = scopeRows()
  let all = true
  let some = false
  let selectable = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!canSelect(row)) continue
    selectable++
    if (m.has(keyOf(row))) some = true
    else all = false
    if (some && !all) break // 半选态：提前退出
  }
  return { all: selectable > 0 && all, some }
})
const canSelectAllData = computed(
  () => props.mode === 'client' && !props.tree && pageOn.value && processed.value.length > pagedRows.value.length && headerState.value.all,
)
function selectAllData() {
  const rows = processed.value
  const m = selection.value
  for (let i = 0; i < rows.length; i++) if (canSelect(rows[i])) m.set(keyOf(rows[i]), rows[i])
  triggerRef(selection)
  emitSelection()
}
function clearSelection() {
  selection.value.clear()
  triggerRef(selection)
  emitSelection()
}
const getSelectedKeys = () => Array.from(selection.value.keys())
const getSelectedRows = () => Array.from(selection.value.values())
function runBatch(action: BatchAction) {
  if (action.confirm && !window.confirm(action.confirm)) return
  emit('batch-action', { action, keys: getSelectedKeys(), rows: getSelectedRows() })
}

/* =========================================================================
 * 排序 / 筛选 / 分页
 * ========================================================================= */
function currentQuery(): TableQuery {
  return {
    page: page.value,
    pageSize: pageSize.value,
    sorts: sorts.value.map((s) => ({ ...s })),
    filter: { logic: filterApplied.value.logic, conditions: activeConditions(filterApplied.value) },
    groupBy: groupBy.value,
  }
}
let infGen = 0
let infTimer = 0
function resetInfinite() {
  infGen++
  infCache.clear()
  infPending.value = 0
  infVersion.value++
  scheduleInf(0)
}
function scheduleInf(delay = 60) {
  clearTimeout(infTimer)
  infTimer = window.setTimeout(loadVisibleBlocks, delay) // 快速滚动时合并，只请求停下来的位置
}
function loadVisibleBlocks() {
  if (!props.infinite || !props.loadBlock) return
  const need = infCache.needed(startIdx.value, endIdx.value, infTotal.value, 1)
  const keep = new Set(need)
  infCache.abortOutside(keep) // 取消已经滚过去的在途请求
  for (const b of need) {
    infCache.touch(b)
    if (!infCache.has(b) && !infCache.pending.has(b)) void fetchBlock(b)
  }
  infPending.value = infCache.pending.size
  if (infCache.evict(keep).length) infVersion.value++ // LRU 淘汰，内存有上限
}
async function fetchBlock(b: number) {
  const gen = infGen
  const ctrl = new AbortController()
  infCache.pending.set(b, ctrl)
  infPending.value = infCache.pending.size
  try {
    const q = { offset: b * infCache.blockSize, limit: infCache.blockSize, sorts: sorts.value.map((x) => ({ ...x })), filter: currentQuery().filter, groupBy: groupBy.value }
    const res = await props.loadBlock!(q, ctrl.signal)
    if (gen !== infGen || ctrl.signal.aborted) return
    infCache.set(b, res.rows)
    infCache.evict(new Set(infCache.needed(startIdx.value, endIdx.value, res.total, 1))) // 新块到达后立即按 LRU 淘汰
    const first = infTotal.value === 0
    if (res.total !== infTotal.value) infTotal.value = res.total
    infVersion.value++
    if (first) scheduleInf(0) // 总数刚知道：补载视口内其余的块
  } catch (e) {
    if (gen === infGen && !ctrl.signal.aborted) emit('load-error', e)
  } finally {
    if (gen === infGen) {
      infCache.pending.delete(b)
      infPending.value = infCache.pending.size
    }
  }
}
watch([startIdx, endIdx], () => {
  if (props.infinite) scheduleInf()
})
function triggerRequest() {
  if (props.infinite) resetInfinite()
  else if (isServer.value) emit('request', currentQuery())
}
const busyInitial = computed(() => props.loading || (!!props.infinite && infTotal.value === 0 && infPending.value > 0))
function resetViewport() {
  cancelEdit()
  scrollToTop()
}

const sortMap = computed(() => new Map(sorts.value.map((s, i) => [s.key, { order: s.order, idx: i }])))
const sortCount = computed(() => sorts.value.length)
const isSortable = (c: LayoutColumn) => c.kind === 'data' && !!c.def?.sortable

function applySorts(list: SortState[]) {
  sorts.value = list
  page.value = 1
  resetViewport()
  emit('sort-change', list)
  triggerRequest()
}
function onHeaderClick(e: Event, col: LayoutColumn) {
  if (!isSortable(col)) return
  const key = col.key
  const cur = sorts.value.find((s) => s.key === key)
  const next: SortOrder | null = !cur ? 'asc' : cur.order === 'asc' ? 'desc' : null
  const additive = (e as MouseEvent).shiftKey && props.multiSort
  let list: SortState[]
  if (additive) {
    if (!cur) list = [...sorts.value, { key, order: 'asc' }]
    else if (next) list = sorts.value.map((s) => (s.key === key ? { key, order: next } : s))
    else list = sorts.value.filter((s) => s.key !== key)
  } else {
    list = next ? [{ key, order: next }] : []
  }
  applySorts(list)
}
const ariaSort = (c: LayoutColumn) => {
  const s = sortMap.value.get(c.key)
  return s ? (s.order === 'asc' ? 'ascending' : 'descending') : c.def?.sortable ? 'none' : undefined
}
function applyFilter(f: FilterState) {
  filterApplied.value = f
  page.value = 1
  resetViewport()
  emit('filter-change', f)
  triggerRequest()
}
const filteredKeys = computed(() => new Set(activeConditions(filterApplied.value).map((c) => c.field)))

function onPageChange(p: number) {
  page.value = p
  resetViewport()
  emit('page-change', { page: p, pageSize: pageSize.value })
  triggerRequest()
}
function onPageSizeChange(s: number) {
  pageSize.value = s
  page.value = 1
  resetViewport()
  emit('page-change', { page: 1, pageSize: s })
  triggerRequest()
}
watch([totalCount, pageSize], () => {
  if (props.mode !== 'client' || !pageOn.value) return
  const max = Math.max(1, Math.ceil(totalCount.value / pageSize.value))
  if (page.value > max) page.value = max
})

/* =========================================================================
 * 列：拖拽列宽 / 显示隐藏 / 顺序
 * ========================================================================= */
function startResize(e: PointerEvent, col: LayoutColumn) {
  const def = col.def
  if (!def) return
  const target = e.currentTarget as HTMLElement
  target.setPointerCapture(e.pointerId)
  const startX = e.clientX
  const startW = col.width
  const lo = def.minWidth ?? 60
  const hi = def.maxWidth ?? 800
  let raf = 0
  let pending = startW
  const apply = () => {
    raf = 0
    widths[def.key] = pending
  }
  const move = (ev: PointerEvent) => {
    pending = clamp(startW + ev.clientX - startX, lo, hi)
    if (!raf) raf = requestAnimationFrame(apply) // 用 rAF 合并，每帧最多重排一次
  }
  const up = () => {
    target.removeEventListener('pointermove', move)
    target.removeEventListener('pointerup', up)
    target.removeEventListener('pointercancel', up)
    if (raf) cancelAnimationFrame(raf)
    apply()
    emit('column-resize', { key: def.key, width: pending })
  }
  target.addEventListener('pointermove', move)
  target.addEventListener('pointerup', up)
  target.addEventListener('pointercancel', up)
}
function resetWidth(col: LayoutColumn) {
  delete widths[col.key]
}
function toggleColumns(keys: string[], v: boolean) {
  for (const k of keys) visibility[k] = v
}
function reorderColumns(keys: string[]) {
  order.value = keys
}
function resetColumns() {
  for (const k of Object.keys(visibility)) delete visibility[k]
  for (const k of Object.keys(widths)) delete widths[k]
  order.value = []
}

/* =========================================================================
 * 行内编辑
 * ========================================================================= */
const edit = reactive({
  rowKey: null as RowKey | null,
  mode: 'cell' as 'cell' | 'row',
  colKey: null as string | null,
  draft: {} as Record<string, unknown>,
  errors: {} as Record<string, string>,
  saving: false,
})
let editingRow: any = null

const editorOf = (d: ColumnDef): Required<Pick<EditorConfig, 'type'>> & EditorConfig => {
  const cfg = typeof d.editable === 'object' ? d.editable : {}
  const ft = d.filterType
  const type = cfg.type ?? (ft === 'number' ? 'number' : ft === 'select' ? 'select' : ft === 'date' ? 'date' : ft === 'boolean' ? 'switch' : 'text')
  return { ...cfg, type, options: cfg.options ?? d.filterOptions }
}
const cellValue = (row: any, d: ColumnDef) => createAccessor(d.dataIndex ?? d.key)(row)
const cellText = (d: ColumnDef, row: any) => {
  const v = cellValue(row, d)
  return d.formatter ? d.formatter(v, row) : v == null ? '' : String(v)
}
const makeCtx = (r: { row: any; index: number }, d: ColumnDef): CellContext => ({
  row: r.row, value: cellValue(r.row, d), column: d, rowIndex: r.index,
})

const firstEditableKey = computed(() => dataDefs.value.find((d) => d.editable)?.key)
const isEditingRow = (key: RowKey) => edit.rowKey === key
function isEditingCell(key: RowKey, d?: ColumnDef) {
  if (!d || edit.rowKey !== key || !d.editable) return false
  return edit.mode === 'row' || edit.colKey === d.key
}
function resetEdit() {
  edit.rowKey = null
  edit.colKey = null
  edit.draft = {}
  edit.errors = {}
  editingRow = null
}
function cancelEdit() {
  if (edit.rowKey !== null) resetEdit()
}
function onCellDblClick(row: any, key: RowKey, col: LayoutColumn) {
  if (props.editMode !== 'cell' || col.kind !== 'data' || !col.def?.editable || edit.saving || isGroupRow(row)) return
  cancelEdit()
  editingRow = row
  edit.rowKey = key
  edit.mode = 'cell'
  edit.colKey = col.def.key
  edit.draft = { [col.def.key]: cellValue(row, col.def) }
  edit.errors = {}
}
function startRowEdit(row: any, key: RowKey = keyOf(row)) {
  if (edit.saving) return
  cancelEdit()
  editingRow = row
  edit.rowKey = key
  edit.mode = 'row'
  edit.colKey = null
  const draft: Record<string, unknown> = {}
  for (const d of dataDefs.value) if (d.editable) draft[d.key] = cellValue(row, d)
  edit.draft = draft
  edit.errors = {}
}
function validate(d: ColumnDef, v: unknown, row: any): string | null {
  const cfg = editorOf(d)
  const blank = v === '' || v === null || v === undefined
  if (cfg.required && blank) return '必填项'
  if (!blank && cfg.type === 'number') {
    if (typeof v !== 'number' || Number.isNaN(v)) return '请输入数字'
    if (cfg.min !== undefined && v < cfg.min) return `不能小于 ${cfg.min}`
    if (cfg.max !== undefined && v > cfg.max) return `不能大于 ${cfg.max}`
  }
  const r = cfg.validator?.(v, row)
  return typeof r === 'string' ? r : null
}
async function saveEdit() {
  if (edit.rowKey === null || edit.saving || !editingRow) return
  const row = editingRow
  const rowKey = edit.rowKey
  const keys = edit.mode === 'cell' ? [edit.colKey as string] : Object.keys(edit.draft)

  const errors: Record<string, string> = {}
  for (const k of keys) {
    const d = colMap.value.get(k)
    const err = d ? validate(d, edit.draft[k], row) : null
    if (err) errors[k] = err
  }
  edit.errors = errors
  if (Object.keys(errors).length) return

  const changes: EditPayload['changes'] = {}
  for (const k of keys) {
    const d = colMap.value.get(k)!
    const oldValue = cellValue(row, d)
    const newValue = edit.draft[k]
    if (!Object.is(oldValue, newValue)) changes[k] = { oldValue, newValue }
  }
  if (!Object.keys(changes).length) return resetEdit()

  const payload: EditPayload = { row, rowKey, changes }
  edit.saving = true
  try {
    if ((await props.beforeSave?.(payload)) === false) return
    for (const k of Object.keys(changes)) {
      const d = colMap.value.get(k)!
      setByPath(row, d.dataIndex ?? d.key, changes[k].newValue)
    }
    refresh(Object.keys(changes), [row])
    resetEdit()
    emit('edit-saved', payload)
  } catch (err) {
    edit.errors = { [keys[0]]: err instanceof Error ? err.message : '保存失败' }
  } finally {
    edit.saving = false
  }
}
function onEditorBlur() {
  if (edit.mode === 'cell' && !edit.saving) saveEdit()
}
/** 数据被原地修改后调用；传入变动的列 key 可避免不必要的重新排序 */
function refresh(changedKeys?: string[], changedRows?: any[]) {
  renderVersion.value++
  workerClient?.invalidate(changedKeys) // Worker 里缓存的这些列已过期，下次运行时重新发送
  const affects =
    !changedKeys || changedKeys.some((k) => sorts.value.some((s) => s.key === k) || filteredKeys.value.has(k) || k === groupBy.value)
  if (!(affects && props.mode === 'client')) return
  if (changedKeys && changedRows && tryPatch(changedKeys, changedRows)) return
  processVersion.value++
}

/**
 * 增量更新：编辑的是排序列、且没有改变筛选结果时，不整表重排，
 * 而是在已排序数组里把这几行就地移动到新位置（邻居仍有序则零移动，否则 O(n) 定位 + 二分 + splice）。
 * 返回 false 表示条件不满足，调用方会退回全量重算。
 */
function tryPatch(changedKeys: string[], rows: any[]): boolean {
  if (props.tree || props.infinite || !sortSpec.value.length) return false
  if (!rows.length || rows.length > 16 || computing.value) return false
  if (changedKeys.some((k) => filteredKeys.value.has(k))) return false // 可能改变筛选命中状态
  const arr = processed.value as any[]
  if (arr === rawData.value || !Array.isArray(arr)) return false // 不是排序产生的独立数组
  const meta = getSortMeta(arr)
  if (!meta || !changedKeys.some((k) => meta.specs.some((x) => x.key === k))) return false
  if (rows.some((r) => needsFullResort(meta, r))) return false // 新值需要 Collator，交给全量重排
  const cmp = makeRowComparator(meta)
  for (const r of rows) if (!repositionRow(arr, r, cmp).found) return false
  patchVersion.value++
  return true
}

/* =========================================================================
 * 行拖拽排序（指针事件实现：支持自动滚动，与虚拟滚动兼容）
 * ========================================================================= */
const drag = reactive({ active: false, fromIndex: -1, overIndex: -1, position: 'before' as 'before' | 'after', lineTop: 0 })
let dragCleanup: (() => void) | null = null

function startRowDrag(e: PointerEvent, r: VisibleRow) {
  if (!dragEnabled.value || e.button !== 0 || r.group || r.loading) return
  const el = scrollerRef.value
  if (!el) return
  e.preventDefault()
  const fromKey = r.key
  let lastY = e.clientY
  let raf = 0
  drag.active = true
  drag.fromIndex = r.index
  drag.overIndex = r.index
  drag.position = 'before'

  const update = () => {
    const rect = el.getBoundingClientRect()
    const v = lastY - rect.top // 指针在滚动容器里的纵向位置
    const edge = 36
    if (v < headerTotalHeight.value + edge) el.scrollTop -= Math.min(24, (headerTotalHeight.value + edge - v) / 2)
    else if (v > el.clientHeight - summaryHeight.value - edge) el.scrollTop += Math.min(24, (v - (el.clientHeight - summaryHeight.value - edge)) / 2)
    const m = model.value
    if (m.count === 0) return
    const y = clamp(lastY - rect.top + el.scrollTop - headerTotalHeight.value, 0, m.total - 1)
    const idx = m.indexAt(y)
    const off = m.offsetOf(idx)
    const h = m.heightOf(idx)
    drag.overIndex = idx
    drag.position = y - off > h / 2 ? 'after' : 'before'
    drag.lineTop = off + (drag.position === 'after' ? h : 0)
  }
  const loop = () => {
    update()
    raf = requestAnimationFrame(loop)
  }
  const move = (ev: PointerEvent) => {
    lastY = ev.clientY
  }
  const finish = (commit: boolean) => {
    cleanup()
    if (!commit) return
    const rows = displayRows.value
    const target = rows[drag.overIndex]
    const from = rows[drag.fromIndex]
    if (!target || !from || drag.overIndex === drag.fromIndex) return
    let to = drag.overIndex + (drag.position === 'after' ? 1 : 0)
    if (drag.fromIndex < to) to--
    if (to === drag.fromIndex) return
    emit('row-reorder', {
      row: from, key: fromKey, targetRow: target, targetKey: keyOf(target),
      position: drag.position, fromIndex: drag.fromIndex, toIndex: to,
    })
  }
  const up = () => finish(true)
  const key = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') finish(false)
  }
  const cleanup = () => {
    cancelAnimationFrame(raf)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key)
    drag.active = false
    dragCleanup = null
  }
  const cancel = () => finish(false)
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key)
  dragCleanup = cleanup
  loop()
}

/* =========================================================================
 * 右键菜单
 * ========================================================================= */
const menu = reactive({ visible: false, x: 0, y: 0, items: [] as ContextMenuItem[], ctx: null as ContextMenuContext | null })

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea') // 非安全上下文的降级方案
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}

const BUILTIN_MENU: Record<string, (ctx: ContextMenuContext) => ContextMenuItem | null> = {
  copyCell: (ctx) =>
    ctx.row && ctx.column ? { key: 'copyCell', label: '复制单元格', onClick: () => void copyText(cellText(ctx.column!, ctx.row)) } : null,
  copyRow: (ctx) =>
    ctx.row
      ? { key: 'copyRow', label: '复制整行（制表符分隔）', onClick: () => void copyText(dataDefs.value.map((d) => cellText(d, ctx.row)).join('\t')) }
      : null,
  selectRow: (ctx) => {
    if (!props.selectable || !ctx.row || ctx.rowKey === undefined || !canSelect(ctx.row)) return null
    const on = isSelected(ctx.rowKey)
    return { key: 'selectRow', label: on ? '取消选择此行' : '选择此行', onClick: () => toggleRow(ctx.row, ctx.rowKey!, !on) }
  },
  expandRow: (ctx) =>
    props.expandable && ctx.row && ctx.rowKey !== undefined && canExpand(ctx.row)
      ? { key: 'expandRow', label: isExpanded(ctx.rowKey) ? '收起详情' : '展开详情', onClick: () => toggleExpand(ctx.row, ctx.rowKey!) }
      : null,
  sortAsc: (ctx) =>
    ctx.column?.sortable ? { key: 'sortAsc', label: '升序排序', onClick: () => applySorts([{ key: ctx.column!.key, order: 'asc' }]) } : null,
  sortDesc: (ctx) =>
    ctx.column?.sortable ? { key: 'sortDesc', label: '降序排序', onClick: () => applySorts([{ key: ctx.column!.key, order: 'desc' }]) } : null,
  clearSort: () => (sorts.value.length ? { key: 'clearSort', label: '清除排序', onClick: () => applySorts([]) } : null),
  hideColumn: (ctx) =>
    ctx.column && ctx.column.hideable !== false
      ? { key: 'hideColumn', label: '隐藏此列', onClick: () => toggleColumns([ctx.column!.key], false) }
      : null,
  exportCsv: () =>
    props.exportable ? { key: 'exportCsv', label: '导出全部为 CSV', onClick: () => void runExport({ format: 'csv', scope: 'all' }) } : null,
  exportXlsx: () =>
    props.exportable ? { key: 'exportXlsx', label: '导出全部为 Excel', onClick: () => void runExport({ format: 'xlsx', scope: 'all' }) } : null,
}
const DEFAULT_CELL_MENU = ['copyCell', 'copyRow', 'divider', 'selectRow', 'expandRow', 'divider', 'exportXlsx', 'exportCsv']
const DEFAULT_HEADER_MENU = ['sortAsc', 'sortDesc', 'clearSort', 'divider', 'hideColumn']

function resolveMenu(ctx: ContextMenuContext): ContextMenuItem[] {
  const cm = props.contextMenu
  const specs: ContextMenuSpec[] =
    typeof cm === 'function' ? cm(ctx) : Array.isArray(cm) ? cm : ctx.area === 'header' ? DEFAULT_HEADER_MENU : DEFAULT_CELL_MENU
  const out: ContextMenuItem[] = []
  for (const s of specs) {
    const item: ContextMenuItem | null =
      typeof s === 'string' ? (s === 'divider' ? { key: 'divider', divider: true } : (BUILTIN_MENU[s]?.(ctx) ?? null)) : s
    if (!item) continue
    if (item.divider && (!out.length || out[out.length - 1].divider)) continue // 去掉开头 / 连续的分隔线
    out.push(item)
  }
  while (out.length && out[out.length - 1].divider) out.pop()
  return out
}
function openMenu(e: MouseEvent, ctx: ContextMenuContext) {
  if (!props.contextMenu) return
  const items = resolveMenu(ctx)
  if (!items.length) return
  e.preventDefault()
  menu.items = items
  menu.ctx = ctx
  menu.x = e.clientX
  menu.y = e.clientY
  menu.visible = true
}
function onCellContextMenu(e: MouseEvent, r: VisibleRow, col: LayoutColumn) {
  if (r.group || r.loading) return
  openMenu(e, { area: 'cell', row: r.row, rowKey: r.key, rowIndex: r.index, column: col.def })
}
function onHeaderContextMenu(e: MouseEvent, col: LayoutColumn) {
  if (col.kind !== 'data') return
  openMenu(e, { area: 'header', column: col.def })
}
function onMenuSelect(item: ContextMenuItem) {
  const ctx = menu.ctx!
  menu.visible = false
  item.onClick?.(ctx)
  emit('context-menu-action', { key: item.key, ctx })
}

/* =========================================================================
 * 导出（流式）
 * ========================================================================= */
const exporting = reactive({ active: false, done: 0, total: undefined as number | undefined, format: 'csv', ctrl: null as AbortController | null })
const exportPercent = computed(() => (exporting.total ? Math.min(100, Math.round((exporting.done / exporting.total) * 100)) : null))
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

function buildExportColumns(mode: 'raw' | 'display'): ExportColumn[] {
  return dataDefs.value
    .filter((d) => d.exportable !== false)
    .map((d) => ({
      key: d.key,
      title: d.title,
      width: Math.round(widthOf(d) / 7),
      get: (row: any) => {
        const v = cellValue(row, d)
        if (d.exportValue) return d.exportValue(v, row)
        return mode === 'display' && d.formatter ? d.formatter(v, row) : v
      },
    }))
}

async function* exportSource(scope: ExportRequest['scope'], signal: AbortSignal, setTotal: (n?: number) => void): AsyncGenerator<any[]> {
  const size = props.exportPageSize
  if (scope === 'selected') {
    const rows = getSelectedRows()
    setTotal(rows.length)
    yield* chunked(rows, size)
    return
  }
  if (scope === 'page') {
    const rows = displayRows.value.filter((r) => !isGroupRow(r))
    setTotal(rows.length)
    yield* chunked(rows, size)
    return
  }
  if (isServer.value) {
    const loader =
      props.exportLoader ??
      (props.infinite && props.loadBlock
        ? (q: TableQuery, sig: AbortSignal) =>
            props.loadBlock!({ offset: (q.page - 1) * q.pageSize, limit: q.pageSize, sorts: q.sorts, filter: q.filter, groupBy: q.groupBy }, sig)
        : undefined)
    if (!loader) {
      const rows = displayRows.value.filter((r) => !isGroupRow(r))
      setTotal(rows.length)
      yield* chunked(rows, size)
      return
    }
    let p = 1
    let got = 0
    for (;;) {
      if (signal.aborted) throw new DOMException('导出已取消', 'AbortError')
      const res = await loader({ ...currentQuery(), page: p, pageSize: size }, signal)
      setTotal(res.total)
      if (!res.rows.length) return
      yield res.rows
      got += res.rows.length
      if (got >= res.total) return
      p++
    }
  }
  if (props.tree && treeView.value) {
    const all = Array.from(walkTree(treeView.value.roots, treeView.value.childrenOf))
    setTotal(all.length)
    yield* chunked(all, size)
    return
  }
  const rows = processed.value
  setTotal(rows.length)
  yield* chunked(rows, size)
}

/** 注意：必须在用户手势（点击）的同步调用链中调用，才能弹出系统"另存为"对话框 */
function runExport(req: ExportRequest): Promise<void> {
  if (exporting.active) return Promise.resolve()
  const filename = req.filename ?? defaultFilename(props.exportFilename, req.format)
  const sinkPromise = createFileSink(filename, req.format) // 第一步就同步发起
  return (async () => {
    let sink
    try {
      sink = await sinkPromise
    } catch (e) {
      if (!isAbort(e)) emit('export-error', e)
      return // 用户在保存对话框里点了取消
    }
    const ctrl = new AbortController()
    exporting.active = true
    exporting.done = 0
    exporting.total = undefined
    exporting.format = req.format
    exporting.ctrl = ctrl
    try {
      const res = await exportTo(sink, {
        format: req.format,
        columns: buildExportColumns(req.valueMode ?? 'raw'),
        source: exportSource(req.scope, ctrl.signal, (n) => (exporting.total = n)),
        sheetName: props.exportSheetName,
        signal: ctrl.signal,
        onProgress: (done) => (exporting.done = done),
      })
      emit('export-done', { ...res, filename, format: req.format })
    } catch (e) {
      if (!isAbort(e)) emit('export-error', e)
    } finally {
      exporting.active = false
      exporting.ctrl = null
    }
  })()
}

/* =========================================================================
 * 状态持久化：存储适配器 / 版本迁移 / 跨标签页 / URL / 命名视图
 * ========================================================================= */
const adapter: PersistAdapter | null = props.persist
  ? (props.persistAdapter ?? (props.persistStorage ? fromStorage(props.persistStorage) : defaultAdapter()))
  : null
const storageKey = props.persist ? `vdt:${props.persist}` : ''
const persistOn = (f: PersistField) => !!adapter && (props.persistInclude ?? PERSIST_FIELDS).includes(f)
let suppress = false // 应用外部状态时不回写，避免循环

const schemaOpts = () => ({
  version: props.persistVersion,
  topKeys: props.columns.map((c) => c.key),
  leafKeys: leafDefs.value.map((c) => c.key),
  migrations: props.persistMigrations,
  aliases: props.columnAliases,
})

function snapshot(all = false): TableState {
  const inc = (f: PersistField) => all || persistOn(f)
  const s: TableState = {
    format: 2,
    schemaVersion: props.persistVersion,
    columns: props.columns.map((c) => c.key),
    leaves: leafDefs.value.map((c) => c.key),
    updatedAt: Date.now(),
  }
  if (inc('widths')) s.widths = { ...widths }
  if (inc('visibility')) s.visibility = { ...visibility }
  if (inc('order')) s.order = [...order.value]
  if (inc('sorts')) s.sorts = sorts.value.map((x) => ({ ...x }))
  if (inc('filter')) s.filter = JSON.parse(JSON.stringify(filterApplied.value))
  if (inc('pageSize')) s.pageSize = pageSize.value
  if (inc('groupBy')) s.groupBy = groupBy.value
  if (!all) s.activeViewId = activeViewId.value
  return s
}

function applyState(s: Partial<TableState>, include: PersistField[] = PERSIST_FIELDS) {
  suppress = true
  const has = (f: PersistField) => include.includes(f)
  if (has('widths')) {
    for (const k of Object.keys(widths)) delete widths[k]
    Object.assign(widths, s.widths ?? {})
  }
  if (has('visibility')) {
    for (const k of Object.keys(visibility)) delete visibility[k]
    Object.assign(visibility, s.visibility ?? {})
  }
  if (has('order')) order.value = s.order ? [...s.order] : []
  if (has('sorts')) sorts.value = s.sorts ? s.sorts.map((x) => ({ ...x })) : []
  if (has('filter')) filterApplied.value = s.filter ? JSON.parse(JSON.stringify(s.filter)) : { logic: 'and', conditions: [] }
  if (has('pageSize') && s.pageSize) pageSize.value = s.pageSize
  if (has('groupBy')) groupBy.value = s.groupBy ?? null
  if ('activeViewId' in s) activeViewId.value = s.activeViewId ?? null
  nextTick(() => {
    suppress = false
  })
}

const queryFingerprint = () => stableStringify([sorts.value, activeConditions(filterApplied.value), filterApplied.value.logic, pageSize.value, groupBy.value])

let savedApplied = false
function applyRaw(raw: string | null | undefined) {
  const parsed = parseState(raw)
  if (!parsed) return
  const { state, report } = reconcileState(parsed, schemaOpts())
  if (!state) return
  applyState(state, props.persistInclude ?? PERSIST_FIELDS)
  savedApplied = true
  if (report.migrated || report.addedColumns.length || report.removedColumns.length || report.droppedSorts || report.droppedFilters) {
    emit('state-migrated', report)
  }
}

let persistTimer = 0
async function flushPersist() {
  if (!adapter) return
  clearTimeout(persistTimer)
  persistTimer = 0
  const raw = JSON.stringify(snapshot())
  try {
    await adapter.save(storageKey, raw)
    channel?.post(raw)
  } catch (err) {
    emit('persist-error', err)
  }
}
function schedulePersist() {
  if (!adapter) return
  clearTimeout(persistTimer)
  persistTimer = window.setTimeout(flushPersist, 300) // 拖拽列宽等连续操作合并写入
}

/* ---- 跨标签页 ---- */
let channel: SyncChannel | null = null
function applyRemote(raw: string) {
  const before = queryFingerprint()
  applyRaw(raw)
  emit('state-sync')
  nextTick(() => {
    if (isServer.value && before !== queryFingerprint()) {
      page.value = 1
      triggerRequest()
    }
  })
}

/* ---- URL ---- */
const urlOpt = computed<UrlSyncOptions | undefined>(() => (props.urlSync ? (typeof props.urlSync === 'object' ? props.urlSync : {}) : undefined))
function applyUrl(full = false) {
  const o = urlOpt.value
  if (!o) return
  suppress = true
  const u = parseUrlState(new URLSearchParams(window.location.search), o)
  if (full || u.sorts) sorts.value = u.sorts ?? []
  if (full || u.filter) filterApplied.value = u.filter ?? { logic: 'and', conditions: [] }
  if (full || 'groupBy' in u) groupBy.value = u.groupBy ?? null
  if (full || u.pageSize) pageSize.value = u.pageSize ?? defaultPageSize
  if (full || u.page) page.value = u.page ?? 1
  nextTick(() => {
    suppress = false
  })
}
function writeUrlState() {
  const o = urlOpt.value
  if (!o || suppress) return
  writeUrl(
    serializeUrlState(
      { page: page.value, pageSize: pageSize.value, sorts: sorts.value, filter: { logic: filterApplied.value.logic, conditions: activeConditions(filterApplied.value) }, groupBy: groupBy.value },
      { pageSize: defaultPageSize },
      o,
    ),
    o,
  )
}
function onPopState() {
  applyUrl(true)
  nextTick(() => {
    resetViewport()
    triggerRequest()
  })
}

/* ---- 命名视图 ---- */
const views = ref<SavedView[]>([])
const uid = () => Math.random().toString(36).slice(2, 10)
const viewFields = (s: Partial<TableState>) =>
  stableStringify({ w: s.widths ?? {}, v: s.visibility ?? {}, o: s.order ?? [], s: s.sorts ?? [], f: (s.filter?.conditions ?? []).map((c) => [c.field, c.operator, c.value]), l: s.filter?.logic ?? 'and', p: s.pageSize, g: s.groupBy ?? null })
const viewDirty = computed(() => {
  const v = views.value.find((x) => x.id === activeViewId.value)
  if (!v) return false
  const cur = snapshot(true)
  return viewFields({ ...cur, pageSize: v.state.pageSize ?? cur.pageSize }) !== viewFields(v.state)
})

async function refreshViews() {
  if (!props.viewStore) return
  try {
    views.value = await props.viewStore.list()
  } catch (err) {
    emit('persist-error', err)
  }
}
function applyView(v: SavedView | null) {
  if (!v) {
    applyState({ activeViewId: null, widths: {}, visibility: {}, order: [], sorts: [], filter: undefined, groupBy: null })
    pageSize.value = defaultPageSize
  } else {
    const { state, report } = reconcileState(v.state, schemaOpts())
    if (!state) return
    applyState({ ...state, activeViewId: v.id })
    if (report.removedColumns.length || report.droppedSorts || report.droppedFilters) emit('state-migrated', report)
  }
  page.value = 1
  resetViewport()
  triggerRequest()
  schedulePersist()
  emit('view-change', v)
}
async function viewAction(fn: () => Promise<void>) {
  try {
    await fn()
    await refreshViews()
  } catch (err) {
    emit('persist-error', err)
  }
}
const saveNewView = (name: string) =>
  viewAction(async () => {
    const saved = await props.viewStore!.save({ id: uid(), name, state: snapshot(true), isDefault: views.value.length === 0, updatedAt: Date.now() })
    activeViewId.value = saved.id
    schedulePersist()
  })
const overwriteView = (v: SavedView) => viewAction(async () => void (await props.viewStore!.save({ ...v, state: snapshot(true), updatedAt: Date.now() })))
const renameView = (v: SavedView, name: string) => viewAction(async () => void (await props.viewStore!.save({ ...v, name, updatedAt: Date.now() })))
const setDefaultView = (v: SavedView) =>
  viewAction(async () => {
    for (const o of views.value) if (o.isDefault && o.id !== v.id) await props.viewStore!.save({ ...o, isDefault: false })
    await props.viewStore!.save({ ...v, isDefault: true })
  })
const removeView = (v: SavedView) =>
  viewAction(async () => {
    await props.viewStore!.remove(v.id)
    if (activeViewId.value === v.id) activeViewId.value = null
  })

/* ---- 初始化顺序：存储（可异步）→ 默认视图 → URL（优先级最高） ---- */
function bootstrap(): Promise<unknown> | null {
  const afterStorage = (): Promise<unknown> | null => {
    const finish = () => applyUrl()
    if (props.viewStore && !savedApplied && !urlHasState(urlOpt.value)) {
      return props.viewStore
        .list()
        .then((list) => {
          views.value = list
          const d = list.find((v) => v.isDefault)
          if (d) {
            const { state } = reconcileState(d.state, schemaOpts())
            if (state) applyState({ ...state, activeViewId: d.id })
          }
        })
        .catch((e) => emit('persist-error', e))
        .then(finish)
    }
    finish()
    return null
  }

  const raw = adapter ? adapter.load(storageKey) : null
  if (raw && typeof (raw as Promise<string | null>).then === 'function') {
    restoring.value = true
    return (raw as Promise<string | null>)
      .then((r) => applyRaw(r))
      .catch((e) => emit('persist-error', e))
      .then(() => afterStorage())
      .finally(() => {
        restoring.value = false
      })
  }
  applyRaw(raw as string | null)
  return afterStorage()
}
const bootPromise = bootstrap() // 同步存储在 setup 内即完成，首帧就是恢复后的状态

watch([widths, visibility, order, sorts, filterApplied, pageSize, groupBy, activeViewId], () => {
  if (!suppress) schedulePersist()
}, { deep: true })
watch([page, pageSize, sorts, filterApplied, groupBy], writeUrlState, { deep: true })

function resetState() {
  suppress = true
  resetColumns()
  sorts.value = []
  filterApplied.value = { logic: 'and', conditions: [] }
  groupBy.value = null
  activeViewId.value = null
  page.value = 1
  nextTick(() => {
    suppress = false
    writeUrlState()
  })
  if (adapter) void Promise.resolve(adapter.remove(storageKey)).catch((e) => emit('persist-error', e))
  channel?.post('')
  resetViewport()
  triggerRequest()
}

/* =========================================================================
 * 生命周期 / 上下文 / 对外 API
 * ========================================================================= */
let viewObserver: ResizeObserver | null = null
onMounted(async () => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && scrollerRef.value) {
    viewObserver = new ResizeObserver(measure)
    viewObserver.observe(scrollerRef.value)
  }
  if (adapter && props.persistSync) channel = createSyncChannel(`vdt-sync:${storageKey}`, (raw) => (raw ? applyRemote(raw) : undefined))
  if (urlOpt.value) window.addEventListener('popstate', onPopState)
  if (props.viewStore && !views.value.length) refreshViews()
  if (bootPromise) await bootPromise // 等待异步存储恢复，首个请求才带着恢复后的状态
  if (props.infinite) resetInfinite()
  else if (isServer.value && props.autoRequest) emit('request', currentQuery())
})
onBeforeUnmount(() => {
  viewObserver?.disconnect()
  expandObserver?.disconnect()
  rowObserver?.disconnect()
  workerClient?.dispose()
  clearTimeout(infTimer)
  infCache.clear()
  dragCleanup?.()
  exporting.ctrl?.abort()
  channel?.close()
  window.removeEventListener('popstate', onPopState)
  if (persistTimer) void flushPersist()
})
watch(() => props.data, cancelEdit)

provide<TableCtx>(TABLE_CTX, {
  sortMap, sortCount, filteredKeys, headerState, dragEnabled,
  isSortable, ariaSort, onHeaderClick, onHeaderContextMenu, startResize, resetWidth, toggleAll, slots,
})

defineExpose({
  reload: () => (props.infinite ? resetInfinite() : emit('request', currentQuery())),
  getQuery: currentQuery,
  refresh,
  getSelectedKeys,
  getSelectedRows,
  clearSelection,
  scrollToIndex,
  scrollToTop,
  startRowEdit,
  cancelEdit,
  toggleExpand: (key: RowKey) => {
    const row = displayRows.value.find((r) => keyOf(r) === key)
    if (row) toggleExpand(row, key)
  },
  expandAllTree: () => setTreeExpanded(true),
  collapseAllTree: () => setTreeExpanded(false),
  setSorts: applySorts,
  setFilter: applyFilter,
  setGroupBy,
  exportData: runExport,
  cancelExport: () => exporting.ctrl?.abort(),
  resetState,
  applyView,
  /** 供性能测试使用：渲染行数 / 总行数 / 最近一次筛选、排序耗时 */
  getStats: () => ({
    total: totalCount.value,
    rendered: visibleRows.value.length,
    filterMs: perf.filterMs,
    sortMs: perf.sortMs,
    contentHeight: model.value.total,
    scale: scale.value.k,
    viaWorker: viaWorker.value,
    computing: computing.value,
    cachedBlocks: infCache.blocks.size,
    renderedCols: renderCols.value.length,
  }),
  retryInfinite: () => resetInfinite(),
})

const rootStyle = computed(() => ({ height: typeof props.height === 'number' ? `${props.height}px` : props.height }))
const rootClass = computed(() => ({
  'dt--bordered': props.border,
  'dt--striped': props.stripe,
  'dt--sl': showLeftShadow.value,
  'dt--sr': showRightShadow.value,
  'dt--dragging': drag.active,
  'dt--autoh': autoOn.value,
}))
const emptyHeight = 160
const bodyHeight = computed(() => (model.value.count === 0 && !busyInitial.value ? emptyHeight : scale.value.height))
const toolbarVisible = computed(() => props.showToolbar)
</script>

<template>
  <div class="dt" :class="rootClass" :style="rootStyle">
    <!-- 工具栏 -->
    <div v-if="toolbarVisible" class="dt-toolbar">
      <div class="dt-toolbar__left"><slot name="toolbar-left" /></div>
      <div class="dt-toolbar__right">
        <slot name="toolbar-right" />
        <label v-if="groupableDefs.length && !tree" class="dt-groupby">
          分组
          <select class="dt-select" :value="groupBy ?? ''" aria-label="分组依据" @change="setGroupBy(($event.target as HTMLSelectElement).value || null)">
            <option value="">不分组</option>
            <option v-for="d in groupableDefs" :key="d.key" :value="d.key">{{ d.title }}</option>
          </select>
        </label>
        <ViewManager
          v-if="viewStore"
          :views="views"
          :active-id="activeViewId"
          :dirty="viewDirty"
          @open="refreshViews"
          @apply="applyView"
          @clear="applyView(null)"
          @save-new="saveNewView"
          @overwrite="overwriteView"
          @rename="renameView"
          @set-default="setDefaultView"
          @remove="removeView"
        />
        <FilterPanel v-if="filterFields.length" :fields="filterFields" :model-value="filterApplied" @apply="applyFilter" />
        <ColumnSettings :columns="orderedTop" :is-visible="isVisible" @toggle="toggleColumns" @reorder="reorderColumns" @reset="resetColumns" />
        <ExportMenu v-if="exportable" :busy="exporting.active" :selected-count="selectionCount" @export="runExport" />
      </div>
    </div>

    <!-- 导出进度 -->
    <div v-if="exporting.active" class="dt-exportbar" role="status">
      <span>正在导出 {{ exporting.format === 'xlsx' ? 'Excel' : 'CSV' }}：{{ exporting.done.toLocaleString() }}<template v-if="exporting.total"> / {{ exporting.total.toLocaleString() }}</template> 行</span>
      <span class="dt-exportbar__track"><i :style="{ width: `${exportPercent ?? 100}%` }" :class="{ 'is-busy': exportPercent === null }" /></span>
      <button class="dt-btn dt-btn--text" @click="exporting.ctrl?.abort()">取消</button>
    </div>

    <!-- 批量操作栏 -->
    <div v-if="selectable && selectionCount > 0" class="dt-batchbar" role="toolbar" aria-label="批量操作">
      <span>已选择 <b>{{ selectionCount.toLocaleString() }}</b> 项</span>
      <button v-if="canSelectAllData" class="dt-btn dt-btn--text" @click="selectAllData">选择全部 {{ totalCount.toLocaleString() }} 条</button>
      <slot name="batch-actions" :count="selectionCount" :keys="getSelectedKeys" :rows="getSelectedRows" :clear="clearSelection" />
      <button v-for="a in batchActions" :key="a.key" class="dt-btn" :class="{ 'dt-btn--danger': a.danger }" @click="runBatch(a)">{{ a.label }}</button>
      <span class="dt-spacer" />
      <button class="dt-btn dt-btn--text" @click="clearSelection">取消选择</button>
    </div>

    <!-- 表格主体 -->
    <div class="dt-main">
      <div
        ref="scrollerRef"
        class="dt-scroller"
        role="grid"
        :aria-rowcount="totalCount"
        :aria-colcount="layoutCols.length"
        tabindex="-1"
        @scroll.passive="onScroll"
      >
        <div class="dt-inner" :style="{ minWidth: `${totalWidth}px` }">
          <!-- 表头：sticky top。分组表头由 HeaderNode 递归渲染 -->
          <div class="dt-header" role="row" :style="{ height: `${headerTotalHeight}px` }">
            <HeaderNode v-for="n in headerTree" :key="n.key" :node="n" :hh="headerHeight" :depth="headerDepth" />
          </div>

          <!-- 表体：撑开总高度，行用 transform 绝对定位，只渲染 visibleRows -->
          <div class="dt-body" :style="{ height: `${bodyHeight}px` }">
           <div class="dt-rows" :style="rowsStyle">
            <div
              v-for="r in visibleRows"
              :key="r.key"
              class="dt-rowgroup"
              :class="[
                r.group ? undefined : rowClass?.(r.row, r.index),
                {
                  'is-odd': r.index % 2 === 1,
                  'is-selected': isSelected(r.key),
                  'is-editing': isEditingRow(r.key),
                  'is-merged': r.merged,
                  'is-dragsrc': drag.active && drag.fromIndex === r.index,
                  'dt-rowgroup--group': !!r.group,
                  'dt-rowgroup--loading': r.loading,
                },
              ]"
              :style="{ transform: `translateY(${r.top}px)`, height: `${r.height}px`, minWidth: `${totalWidth}px` }"
              :data-index="r.index"
              role="row"
              :aria-rowindex="r.index + 1"
              @click="emit('row-click', { row: r.row, index: r.index, event: $event })"
            >
              <div class="dt-row" :ref="autoOn ? (el) => setRowRef(el, r) : undefined" :style="autoOn ? { minHeight: `${rowHeight}px` } : { height: `${rowHeight}px` }">
                <template v-for="{ col, ci } in renderCols" :key="col.key">
                  <div
                    v-if="r.spans?.[ci]?.colspan !== 0"
                    class="dt-cell"
                    :class="[
                      col.cls,
                      col.def?.cellClass,
                      {
                        'dt-cell--editable': col.def?.editable && !r.group,
                        'dt-cell--editing': col.kind === 'data' && isEditingCell(r.key, col.def),
                        'dt-cell--glabel': !!r.group && col.key === groupLabelKey,
                        'dt-cell--merged': !!r.spans?.[ci] && r.spans[ci]!.rowspan > 1,
                      },
                    ]"
                    :style="cellStyle(r, col, ci)"
                    role="gridcell"
                    @dblclick="onCellDblClick(r.row, r.key, col)"
                    @contextmenu="onCellContextMenu($event, r, col)"
                  >
                    <!-- ⓪ 无限滚动：尚未加载的行（骨架） -->
                    <template v-if="r.loading"><span v-if="col.kind === 'data'" class="dt-skel" /></template>

                    <!-- ① 分组头 -->
                    <template v-else-if="r.group">
                      <template v-if="col.kind === 'data'">
                        <template v-if="col.key === groupLabelKey">
                          <button class="dt-tree__btn" :class="{ 'is-open': !r.group.collapsed }" :aria-expanded="!r.group.collapsed" aria-label="展开/收起分组" @click.stop="toggleGroup(r.group)">›</button>
                          <strong class="dt-text">{{ r.group.label }}</strong>
                          <span class="dt-muted">（{{ r.group.count.toLocaleString() }}）</span>
                        </template>
                        <span v-else-if="col.def!.summary" class="dt-text dt-agg">{{ groupAggText(r.group, col.def!) }}</span>
                      </template>
                    </template>

                    <!-- ② 被纵向合并覆盖的占位格（保持列宽，内容由上方的合并格显示） -->
                    <template v-else-if="r.spans?.[ci]?.rowspan === 0" />

                    <!-- ③ 普通数据行 -->
                    <template v-else>
                      <button
                        v-if="col.kind === 'drag'"
                        class="dt-drag-handle"
                        :disabled="!dragEnabled"
                        :title="dragEnabled ? '拖动调整顺序' : '排序 / 筛选 / 分组 / 树形状态下不可拖拽'"
                        aria-label="拖动调整顺序"
                        @pointerdown="startRowDrag($event, r)"
                        @click.stop
                      >⠿</button>

                      <input
                        v-else-if="col.kind === 'select'"
                        type="checkbox"
                        class="dt-checkbox"
                        aria-label="选择此行"
                        :checked="isSelected(r.key)"
                        :disabled="!canSelect(r.row)"
                        @change="toggleRow(r.row, r.key, ($event.target as HTMLInputElement).checked)"
                        @click.stop
                      />

                      <button
                        v-else-if="col.kind === 'expand'"
                        v-show="canExpand(r.row)"
                        class="dt-expander"
                        :class="{ 'is-open': isExpanded(r.key) }"
                        :aria-expanded="isExpanded(r.key)"
                        aria-label="展开/收起详情"
                        @click.stop="toggleExpand(r.row, r.key)"
                      >›</button>

                      <template v-else-if="col.kind === 'actions'">
                        <template v-if="isEditingRow(r.key) && edit.mode === 'row'">
                          <button class="dt-btn dt-btn--text dt-btn--primary-text" :disabled="edit.saving" @click.stop="saveEdit">保存</button>
                          <button class="dt-btn dt-btn--text" :disabled="edit.saving" @click.stop="cancelEdit">取消</button>
                        </template>
                        <template v-else>
                          <button class="dt-btn dt-btn--text dt-btn--primary-text" @click.stop="startRowEdit(r.row, r.key)">编辑</button>
                          <slot name="row-actions" :row="r.row" :index="r.index" />
                        </template>
                      </template>

                      <template v-else>
                        <span v-if="tree && col.key === treeKey" class="dt-tree" :style="{ paddingLeft: `${r.depth * indent}px` }">
                          <button
                            v-if="r.hasKids"
                            class="dt-tree__btn"
                            :class="{ 'is-open': isTreeExpanded(r.key) }"
                            :aria-expanded="isTreeExpanded(r.key)"
                            aria-label="展开/收起子节点"
                            @click.stop="toggleTree(r.row, r.key)"
                          >{{ treeLoading.has(r.key) ? '…' : '›' }}</button>
                          <span v-else class="dt-tree__spacer" />
                        </span>
                        <CellEditor
                          v-if="isEditingCell(r.key, col.def)"
                          :model-value="edit.draft[col.key]"
                          :type="editorOf(col.def!).type"
                          :options="editorOf(col.def!).options"
                          :error="edit.errors[col.key]"
                          :auto-focus="edit.mode === 'cell' || col.key === firstEditableKey"
                          :commit-on-change="edit.mode === 'cell'"
                          @update:model-value="(v: unknown) => (edit.draft[col.key] = v)"
                          @commit="saveEdit"
                          @cancel="cancelEdit"
                          @blur="onEditorBlur"
                        />
                        <slot v-else :name="`cell-${col.key}`" :row="r.row" :value="cellValue(r.row, col.def!)" :column="col.def" :index="r.index">
                          <RenderCell v-if="col.def!.render" :fn="col.def!.render" :ctx="makeCtx(r, col.def!)" />
                          <span
                            v-else
                            class="dt-text"
                            :class="{ 'dt-text--wrap': col.def!.ellipsis === false }"
                            :title="col.def!.ellipsis === false ? undefined : cellText(col.def!, r.row)"
                          >{{ cellText(col.def!, r.row) }}</span>
                        </slot>
                      </template>
                    </template>
                  </div>
                </template>
              </div>

              <!-- 展开内容：sticky left，水平滚动时始终停在可视区内 -->
              <div v-if="expandable && !r.group && isExpanded(r.key)" :ref="(el) => setExpandRef(el, r.key, r.index)" class="dt-expand" :style="{ width: `${viewportW}px` }">
                <slot name="expand" :row="r.row" :index="r.index">
                  <pre class="dt-expand__json">{{ JSON.stringify(r.row, null, 2) }}</pre>
                </slot>
              </div>
            </div>

           </div>

            <!-- 拖拽落点指示线 -->
            <div v-if="drag.active" class="dt-drop-line" :style="{ transform: `translateY(${drag.lineTop}px)`, minWidth: `${totalWidth}px` }" />

            <div v-if="model.count === 0 && !busyInitial" class="dt-empty" :style="{ width: `${viewportW}px` }">
              <slot name="empty">{{ emptyText }}</slot>
            </div>
          </div>

          <!-- 合计行：sticky bottom -->
          <div v-if="summary" class="dt-summary" role="row" :style="{ height: `${rowHeight}px` }">
            <div v-for="col in layoutCols" :key="col.key" class="dt-cell" :class="col.cls" :style="col.style" role="gridcell">
              <template v-if="col.kind === 'data'">
                <strong v-if="col.key === summaryLabelKey" class="dt-text">{{ summaryLabel }}</strong>
                <span v-else class="dt-text dt-agg">{{ summaryCells[col.key] }}</span>
              </template>
            </div>
          </div>
        </div>
      </div>

      <div v-if="computing || (infinite && infPending > 0 && !busyInitial)" class="dt-busybar" role="progressbar" aria-label="处理中"><i /></div>
      <div v-if="busyInitial || restoring" class="dt-loading" role="status" aria-label="加载中"><span class="dt-spinner" /></div>
    </div>

    <!-- 页脚 -->
    <div v-if="pageOn || infinite || $slots.footer" class="dt-footer">
      <div class="dt-footer__info">
        <slot name="footer">共 {{ totalCount.toLocaleString() }} 条</slot>
      </div>
      <Pagination
        v-if="pageOn"
        :page="page"
        :page-size="pageSize"
        :total="totalCount"
        :page-sizes="pageSizes"
        @update:page="onPageChange"
        @update:page-size="onPageSizeChange"
      />
    </div>

    <ContextMenu v-if="menu.visible" :x="menu.x" :y="menu.y" :items="menu.items" @select="onMenuSelect" @close="menu.visible = false" />
  </div>
</template>
