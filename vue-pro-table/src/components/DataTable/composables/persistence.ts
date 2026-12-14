import type {
  FilterCondition, FilterState, MigrationReport, PersistAdapter, PersistField, SavedView, SortState,
  StateMigration, StorageLike, TableState, UrlSyncOptions, ViewStore,
} from '../types'

export const PERSIST_FIELDS: PersistField[] = ['widths', 'visibility', 'order', 'sorts', 'filter', 'pageSize', 'groupBy']

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const uid = () => Math.random().toString(36).slice(2, 9)

export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`
  if (isObj(v)) {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => v[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/* ============================ 适配器 ============================ */
export function fromStorage(s: StorageLike): PersistAdapter {
  return {
    load: (k) => {
      try { return s.getItem(k) } catch { return null }
    },
    save: (k, v) => {
      try { s.setItem(k, v) } catch { /* 配额不足：忽略 */ }
    },
    remove: (k) => {
      try { s.removeItem(k) } catch { /* ignore */ }
    },
  }
}

export function defaultAdapter(): PersistAdapter | null {
  try {
    return typeof window !== 'undefined' ? fromStorage(window.localStorage) : null
  } catch {
    return null
  }
}

export interface HttpAdapterOptions {
  /** 由持久化 key 生成请求地址，如 (k) => `/api/table-state/${encodeURIComponent(k)}` */
  url: (key: string) => string
  headers?: Record<string, string> | (() => Record<string, string>)
  fetchFn?: typeof fetch
}

/** 服务端存储：GET 读取（404 视为无数据）、PUT 写入、DELETE 清除 */
export function createHttpAdapter(opt: HttpAdapterOptions): PersistAdapter {
  const f = () => opt.fetchFn ?? fetch
  const headers = () => ({ 'Content-Type': 'application/json', ...(typeof opt.headers === 'function' ? opt.headers() : opt.headers) })
  return {
    async load(key) {
      const res = await f()(opt.url(key), { headers: headers() })
      if (res.status === 404 || res.status === 204) return null
      if (!res.ok) throw new Error(`加载表格状态失败：HTTP ${res.status}`)
      return (await res.text()) || null
    },
    async save(key, value) {
      const res = await f()(opt.url(key), { method: 'PUT', headers: headers(), body: value })
      if (!res.ok) throw new Error(`保存表格状态失败：HTTP ${res.status}`)
    },
    async remove(key) {
      await f()(opt.url(key), { method: 'DELETE', headers: headers() })
    },
  }
}

/* ============================ 命名视图 ============================ */
export function createLocalViewStore(namespace: string, storage?: StorageLike): ViewStore {
  const key = `vdt:views:${namespace}`
  const st = (): StorageLike => storage ?? window.localStorage
  const read = (): SavedView[] => {
    try {
      const data = JSON.parse(st().getItem(key) ?? '[]')
      return Array.isArray(data) ? data : []
    } catch {
      return []
    }
  }
  const write = (list: SavedView[]) => st().setItem(key, JSON.stringify(list))
  return {
    async list() {
      return read()
    },
    async save(view) {
      const list = read()
      const i = list.findIndex((v) => v.id === view.id)
      if (view.isDefault) list.forEach((v) => (v.isDefault = false)) // 默认视图唯一
      if (i >= 0) list[i] = view
      else list.push(view)
      write(list)
      return view
    },
    async remove(id) {
      write(read().filter((v) => v.id !== id))
    },
  }
}

export function createHttpViewStore(opt: { baseUrl: string; headers?: Record<string, string>; fetchFn?: typeof fetch }): ViewStore {
  const f = () => opt.fetchFn ?? fetch
  const h = { 'Content-Type': 'application/json', ...opt.headers }
  return {
    async list() {
      const res = await f()(opt.baseUrl, { headers: h })
      if (!res.ok) throw new Error(`加载视图失败：HTTP ${res.status}`)
      return (await res.json()) as SavedView[]
    },
    async save(view) {
      const res = await f()(`${opt.baseUrl}/${encodeURIComponent(view.id)}`, { method: 'PUT', headers: h, body: JSON.stringify(view) })
      if (!res.ok) throw new Error(`保存视图失败：HTTP ${res.status}`)
      return view
    },
    async remove(id) {
      await f()(`${opt.baseUrl}/${encodeURIComponent(id)}`, { method: 'DELETE', headers: h })
    },
  }
}

/* ============================ 解析与校验 ============================ */
function cleanFilter(f: unknown): FilterState | undefined {
  if (!isObj(f) || !Array.isArray(f.conditions)) return undefined
  return {
    logic: f.logic === 'or' ? 'or' : 'and',
    conditions: f.conditions
      .filter((c: unknown): c is Record<string, unknown> => isObj(c) && typeof c.field === 'string' && typeof c.operator === 'string')
      .map((c) => ({ id: typeof c.id === 'string' ? c.id : uid(), field: c.field as string, operator: c.operator as FilterCondition['operator'], value: c.value })),
  }
}
function cleanSorts(v: unknown): SortState[] | undefined {
  if (!Array.isArray(v)) return undefined
  return v.filter((s): s is SortState => isObj(s) && typeof s.key === 'string' && (s.order === 'asc' || s.order === 'desc')).map((s) => ({ key: s.key, order: s.order }))
}

/** 解析并校验；兼容第一版（{version:1}）的持久化数据 */
export function parseState(raw: string | null | undefined): TableState | null {
  if (!raw) return null
  let d: unknown
  try { d = JSON.parse(raw) } catch { return null }
  if (!isObj(d)) return null
  const legacy = d.version === 1 && d.format === undefined
  if (!legacy && d.format !== 2) return null

  const out: TableState = {
    format: 2,
    schemaVersion: legacy ? 1 : typeof d.schemaVersion === 'number' ? d.schemaVersion : 1,
    columns: strArr(d.columns),
    leaves: strArr(d.leaves),
    updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : 0,
  }
  if (isObj(d.widths)) {
    out.widths = {}
    for (const [k, v] of Object.entries(d.widths)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) out.widths[k] = v
  }
  if (isObj(d.visibility)) {
    out.visibility = {}
    for (const [k, v] of Object.entries(d.visibility)) if (typeof v === 'boolean') out.visibility[k] = v
  }
  if (Array.isArray(d.order)) out.order = strArr(d.order)
  out.sorts = cleanSorts(d.sorts)
  out.filter = cleanFilter(d.filter)
  if (typeof d.pageSize === 'number' && d.pageSize > 0) out.pageSize = d.pageSize
  if (typeof d.groupBy === 'string' || d.groupBy === null) out.groupBy = d.groupBy as string | null
  if (typeof d.activeViewId === 'string' || d.activeViewId === null) out.activeViewId = d.activeViewId as string | null
  return out
}

/* ============================ 版本迁移 / 列集合变化 ============================ */
export interface ReconcileOptions {
  version: number
  topKeys: string[]
  leafKeys: string[]
  migrations?: Record<number, StateMigration>
  /** 旧 key → 新 key，用于列改名 */
  aliases?: Record<string, string>
}

/**
 * 把"旧版本保存的状态"对齐到"当前列定义"：
 *  1. 版本迁移：schemaVersion 比当前小，依次执行 migrations[from]；版本比当前大（回滚部署）则丢弃；
 *  2. 列改名：按 aliases 重写所有引用；
 *  3. 列集合变化：删除已不存在的列的设置；新增的列按其在定义中的相对位置插入 order，而不是堆在末尾；
 *  4. 排序 / 筛选 / 分组里引用了已删除的列，剔除并计数。
 */
export function reconcileState(saved: TableState, opt: ReconcileOptions): { state: TableState | null; report: MigrationReport } {
  const report: MigrationReport = {
    fromVersion: saved.schemaVersion, toVersion: opt.version, addedColumns: [], removedColumns: [],
    droppedSorts: 0, droppedFilters: 0, migrated: false,
  }
  if (saved.schemaVersion > opt.version) return { state: null, report }

  let s: TableState = JSON.parse(JSON.stringify(saved))
  for (let v = s.schemaVersion; v < opt.version; v++) {
    const m = opt.migrations?.[v]
    if (m) {
      const next = m(s)
      if (!next) return { state: null, report } // 迁移函数选择丢弃
      s = next
      report.migrated = true
    }
  }

  const alias = (k: string) => opt.aliases?.[k] ?? k
  const renameKeys = <T,>(o: Record<string, T> | undefined) => {
    if (!o) return o
    const out: Record<string, T> = {}
    for (const [k, v] of Object.entries(o)) out[alias(k)] = v
    return out
  }
  s.widths = renameKeys(s.widths)
  s.visibility = renameKeys(s.visibility)
  s.order = s.order?.map(alias)
  s.leaves = s.leaves.map(alias)
  s.columns = s.columns.map(alias)
  if (s.sorts) s.sorts = s.sorts.map((x) => ({ ...x, key: alias(x.key) }))
  if (s.filter) s.filter.conditions = s.filter.conditions.map((c) => ({ ...c, field: alias(c.field) }))
  if (typeof s.groupBy === 'string') s.groupBy = alias(s.groupBy)

  const leafSet = new Set(opt.leafKeys)
  const topSet = new Set(opt.topKeys)
  if (s.leaves.length) {
    const had = new Set(s.leaves)
    report.removedColumns = s.leaves.filter((k) => !leafSet.has(k))
    report.addedColumns = opt.leafKeys.filter((k) => !had.has(k))
  }

  if (s.widths) for (const k of Object.keys(s.widths)) if (!leafSet.has(k)) delete s.widths[k]
  if (s.visibility) for (const k of Object.keys(s.visibility)) if (!leafSet.has(k)) delete s.visibility[k]

  if (s.order && s.order.length) {
    let order = s.order.filter((k, i, a) => topSet.has(k) && a.indexOf(k) === i)
    opt.topKeys.forEach((k, i) => {
      if (order.includes(k)) return
      let prev = -1
      for (let j = i - 1; j >= 0; j--) {
        if (order.includes(opt.topKeys[j])) { prev = order.indexOf(opt.topKeys[j]); break }
      }
      order = [...order.slice(0, prev + 1), k, ...order.slice(prev + 1)]
    })
    s.order = order
  }

  if (s.sorts) {
    const kept = s.sorts.filter((x) => leafSet.has(x.key))
    report.droppedSorts = s.sorts.length - kept.length
    s.sorts = kept
  }
  if (s.filter) {
    const kept = s.filter.conditions.filter((c) => leafSet.has(c.field))
    report.droppedFilters = s.filter.conditions.length - kept.length
    s.filter.conditions = kept
  }
  if (typeof s.groupBy === 'string' && !leafSet.has(s.groupBy)) s.groupBy = null

  s.schemaVersion = opt.version
  s.columns = opt.topKeys
  s.leaves = opt.leafKeys
  return { state: s, report }
}

/* ============================ URL 同步 ============================ */
export interface UrlState {
  page: number
  pageSize: number
  sorts: SortState[]
  filter: FilterState
  groupBy: string | null
}

const prefixOf = (o?: UrlSyncOptions) => o?.prefix ?? 'dt_'

/** 只写入非默认值，保持 URL 简短；filter 用紧凑 JSON */
export function serializeUrlState(s: UrlState, defaults: { pageSize: number }, opt?: UrlSyncOptions): Record<string, string> {
  const p = prefixOf(opt)
  const out: Record<string, string> = {}
  if (s.page > 1) out[`${p}page`] = String(s.page)
  if (s.pageSize !== defaults.pageSize) out[`${p}size`] = String(s.pageSize)
  if (s.sorts.length) out[`${p}sort`] = s.sorts.map((x) => `${encodeURIComponent(x.key)}:${x.order}`).join(',')
  const active = s.filter.conditions
  if (active.length) out[`${p}filter`] = JSON.stringify({ l: s.filter.logic, c: active.map((c) => [c.field, c.operator, c.value]) })
  if (s.groupBy) out[`${p}group`] = s.groupBy
  return out
}

export function parseUrlState(params: URLSearchParams, opt?: UrlSyncOptions): Partial<UrlState> {
  const p = prefixOf(opt)
  const out: Partial<UrlState> = {}
  const page = parseInt(params.get(`${p}page`) ?? '', 10)
  if (page > 0) out.page = page
  const size = parseInt(params.get(`${p}size`) ?? '', 10)
  if (size > 0 && size <= 10000) out.pageSize = size
  const sort = params.get(`${p}sort`)
  if (sort) {
    out.sorts = sort.split(',').flatMap((seg) => {
      const [k, o] = seg.split(':')
      return k && (o === 'asc' || o === 'desc') ? [{ key: decodeURIComponent(k), order: o as SortState['order'] }] : []
    })
  }
  const filter = params.get(`${p}filter`)
  if (filter) {
    try {
      const f = JSON.parse(filter)
      if (isObj(f) && Array.isArray(f.c)) {
        out.filter = {
          logic: f.l === 'or' ? 'or' : 'and',
          conditions: f.c
            .filter((c: unknown): c is [string, string, unknown] => Array.isArray(c) && typeof c[0] === 'string' && typeof c[1] === 'string')
            .map((c) => ({ id: uid(), field: c[0], operator: c[1] as FilterCondition['operator'], value: c[2] })),
        }
      }
    } catch { /* 手写错误的 URL：忽略 */ }
  }
  if (params.has(`${p}group`)) out.groupBy = params.get(`${p}group`) || null
  return out
}

export function writeUrl(values: Record<string, string>, opt?: UrlSyncOptions): void {
  if (typeof window === 'undefined') return
  const p = prefixOf(opt)
  const url = new URL(window.location.href)
  for (const k of [...url.searchParams.keys()]) if (k.startsWith(p)) url.searchParams.delete(k)
  for (const [k, v] of Object.entries(values)) url.searchParams.set(k, v)
  if (url.href === window.location.href) return
  if (opt?.mode === 'push') window.history.pushState(window.history.state, '', url)
  else window.history.replaceState(window.history.state, '', url)
}

export const urlHasState = (opt?: UrlSyncOptions) =>
  typeof window !== 'undefined' && [...new URLSearchParams(window.location.search).keys()].some((k) => k.startsWith(prefixOf(opt)))

/* ============================ 跨标签页同步 ============================ */
export interface SyncChannel {
  post(raw: string): void
  close(): void
}
/** 基于 BroadcastChannel：同源的其他标签页（含 iframe）会收到最新状态 */
export function createSyncChannel(name: string, onMessage: (raw: string) => void): SyncChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  const ch = new BroadcastChannel(name)
  ch.onmessage = (e: MessageEvent) => {
    if (typeof e.data === 'string') onMessage(e.data)
  }
  return { post: (raw) => ch.postMessage(raw), close: () => ch.close() }
}
