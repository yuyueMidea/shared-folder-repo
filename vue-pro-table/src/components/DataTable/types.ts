import type { VNodeChild } from 'vue'

export type RowKey = string | number
export type SortOrder = 'asc' | 'desc'
export interface SortState {
  key: string
  order: SortOrder
}

/* ------------------------------ 筛选 ------------------------------ */
export type FilterType = 'text' | 'number' | 'select' | 'date' | 'boolean'
export type FilterOperator =
  | 'contains' | 'notContains' | 'equals' | 'notEquals' | 'startsWith' | 'endsWith'
  | 'isEmpty' | 'notEmpty'
  | 'gt' | 'gte' | 'lt' | 'lte' | 'between'
  | 'in' | 'notIn'
  | 'before' | 'after'
  | 'is'

export interface FilterCondition {
  id: string
  field: string
  operator: FilterOperator
  value: unknown
}
export interface FilterState {
  logic: 'and' | 'or'
  conditions: FilterCondition[]
}
export interface SelectOption {
  label: string
  value: string | number | boolean
}
export interface FilterField {
  key: string
  title: string
  type: FilterType
  options?: SelectOption[]
}

/* ------------------------------ 列 ------------------------------ */
export interface CellContext<T = any> {
  row: T
  value: unknown
  column: ColumnDef<T>
  rowIndex: number
}

export interface EditorConfig<T = any> {
  type?: 'text' | 'number' | 'select' | 'switch' | 'date'
  options?: SelectOption[]
  required?: boolean
  min?: number
  max?: number
  /** 返回 true 表示通过，返回 string 作为错误提示 */
  validator?: (value: unknown, row: T) => true | string
}

export type AggregateType = 'sum' | 'avg' | 'min' | 'max' | 'count'
/** 自定义聚合：入参是参与聚合的全部行 */
export type AggregateFn = (rows: readonly any[]) => unknown

export interface ColumnDef<T = any> {
  /** 列唯一标识，也是默认取值路径（分组列也需要唯一 key） */
  key: string
  title: string
  /** 多级表头：有 children 的列是"列分组"，自身不渲染数据。fixed 只能设置在最外层 */
  children?: ColumnDef<T>[]
  /** 取值路径，支持 a.b.c，默认等于 key */
  dataIndex?: string
  width?: number
  minWidth?: number
  maxWidth?: number
  fixed?: 'left' | 'right'
  align?: 'left' | 'center' | 'right'
  /** true：内置排序；函数：自定义比较器（仅客户端模式生效） */
  sortable?: boolean | ((a: T, b: T) => number)
  /** 筛选类型；false 表示该列不参与筛选。默认 'text'（有 filterOptions 时为 select） */
  filterType?: FilterType | false
  filterOptions?: SelectOption[]
  hidden?: boolean
  /** 是否允许用户在列设置中隐藏，默认 true */
  hideable?: boolean
  /** 是否允许拖拽列宽，默认 true */
  resizable?: boolean
  /** 单元格内容超出省略（纯文本时），默认 true */
  ellipsis?: boolean
  editable?: boolean | EditorConfig<T>
  formatter?: (value: unknown, row: T) => string
  /** 自定义渲染：返回 VNode / 字符串（可使用 h()） */
  render?: (ctx: CellContext<T>) => VNodeChild
  headerClass?: string
  cellClass?: string
  /** 合计行 / 分组聚合方式 */
  summary?: AggregateType | AggregateFn
  summaryFormatter?: (value: unknown) => string
  /** 可作为"分组依据"出现在工具栏的分组下拉里 */
  groupable?: boolean
  /** 是否参与导出，默认 true */
  exportable?: boolean
  /** 导出取值（优先级最高） */
  exportValue?: (value: unknown, row: T) => string | number | boolean | null | undefined
}

export interface LayoutColumn {
  key: string
  kind: 'select' | 'expand' | 'drag' | 'data' | 'actions'
  title?: string
  def?: ColumnDef
  /** 基础宽度（px） */
  width: number
  fixed?: 'left' | 'right'
  style: Record<string, string>
  cls: string[]
  align: 'left' | 'center' | 'right'
  /** 在数据列中的序号（用于 spanMethod 的 columnIndex） */
  idx: number
}

/* ------------------------------ 多级表头 ------------------------------ */
export interface HNode {
  key: string
  level: number
  title?: string
  leaf?: LayoutColumn
  children?: HNode[]
  style: Record<string, string>
  cls: string[]
}

/* ------------------------------ 分组 / 合并 ------------------------------ */
export interface GroupRow {
  __group: true
  key: string
  value: unknown
  label: string
  count: number
  aggs: Record<string, unknown>
  collapsed: boolean
}
export interface SpanContext<T = any> {
  row: T
  rowIndex: number
  /** 当前展示的行数组（已筛选 / 排序 / 分页），可据此判断相邻行是否相同 */
  rows: readonly T[]
  column: ColumnDef<T>
  columnIndex: number
}
export interface SpanResult {
  rowspan?: number
  colspan?: number
}
export type SpanMethod<T = any> = (ctx: SpanContext<T>) => SpanResult | [number, number] | void | undefined

/* ------------------------------ 右键菜单 / 拖拽 ------------------------------ */
export interface ContextMenuContext<T = any> {
  /** 点击表头时为 undefined */
  row?: T
  rowKey?: RowKey
  rowIndex?: number
  column?: ColumnDef<T>
  area: 'cell' | 'header'
}
export interface ContextMenuItem {
  key: string
  label?: string
  disabled?: boolean
  danger?: boolean
  divider?: boolean
  onClick?: (ctx: ContextMenuContext) => void
}
export type ContextMenuSpec = string | ContextMenuItem
export interface RowReorderPayload<T = any> {
  row: T
  key: RowKey
  targetRow: T
  targetKey: RowKey
  position: 'before' | 'after'
  fromIndex: number
  /** 移动后该行在当前列表中的下标 */
  toIndex: number
}

/* ------------------------------ 导出 ------------------------------ */
export interface ExportRequest {
  format: 'csv' | 'xlsx'
  scope: 'all' | 'page' | 'selected'
  filename?: string
  /** raw：原始值（默认，适合再处理）；display：与界面一致（含 formatter） */
  valueMode?: 'raw' | 'display'
}

/* ------------------------------ 事件载荷 ------------------------------ */
export interface TableQuery {
  page: number
  pageSize: number
  sorts: SortState[]
  filter: FilterState
  groupBy: string | null
}
export interface BatchAction {
  key: string
  label: string
  danger?: boolean
  confirm?: string
}
export interface SelectionPayload<T = any> {
  count: number
  /** 惰性读取，避免大选集每次变化都复制数组 */
  keys: () => RowKey[]
  rows: () => T[]
}
export interface BatchPayload<T = any> {
  action: BatchAction
  keys: RowKey[]
  rows: T[]
}
export interface EditPayload<T = any> {
  row: T
  rowKey: RowKey
  changes: Record<string, { oldValue: unknown; newValue: unknown }>
}

/* ------------------------------ 持久化 ------------------------------ */
export type PersistField = 'widths' | 'visibility' | 'order' | 'sorts' | 'filter' | 'pageSize' | 'groupBy'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** 存储适配器：值一律是 JSON 字符串，可同步也可异步（如服务端接口） */
export interface PersistAdapter {
  load(key: string): Promise<string | null> | string | null
  save(key: string, value: string): Promise<void> | void
  remove(key: string): Promise<void> | void
}

export interface TableState {
  format: 2
  /** 业务方维护的结构版本号，对应 persistVersion */
  schemaVersion: number
  /** 保存时的顶层列 key / 叶子列 key，用于检测列集合变化 */
  columns: string[]
  leaves: string[]
  widths?: Record<string, number>
  visibility?: Record<string, boolean>
  order?: string[]
  sorts?: SortState[]
  filter?: FilterState
  pageSize?: number
  groupBy?: string | null
  activeViewId?: string | null
  updatedAt: number
}
export type StateMigration = (state: TableState) => TableState | null

export interface MigrationReport {
  fromVersion: number
  toVersion: number
  addedColumns: string[]
  removedColumns: string[]
  droppedSorts: number
  droppedFilters: number
  migrated: boolean
}

export interface SavedView {
  id: string
  name: string
  state: TableState
  isDefault?: boolean
  updatedAt: number
}
export interface ViewStore {
  list(): Promise<SavedView[]>
  save(view: SavedView): Promise<SavedView>
  remove(id: string): Promise<void>
}
export interface UrlSyncOptions {
  prefix?: string
  mode?: 'replace' | 'push'
}

/* ------------------------------ 无限滚动（服务端窗口加载） ------------------------------ */
export interface BlockQuery {
  offset: number
  limit: number
  sorts: SortState[]
  filter: FilterState
  groupBy: string | null
}
export type BlockLoader = (q: BlockQuery, signal: AbortSignal) => Promise<{ rows: any[]; total: number }>
