import type { ComputedRef, InjectionKey, Slots } from 'vue'
import type { LayoutColumn, SortOrder } from './types'

/** DataTable 向 HeaderNode 递归组件提供的上下文，避免层层透传 props */
export interface TableCtx {
  sortMap: ComputedRef<Map<string, { order: SortOrder; idx: number }>>
  sortCount: ComputedRef<number>
  filteredKeys: ComputedRef<Set<string>>
  headerState: ComputedRef<{ all: boolean; some: boolean }>
  dragEnabled: ComputedRef<boolean>
  isSortable: (col: LayoutColumn) => boolean
  ariaSort: (col: LayoutColumn) => 'ascending' | 'descending' | 'none' | undefined
  onHeaderClick: (e: Event, col: LayoutColumn) => void
  onHeaderContextMenu: (e: MouseEvent, col: LayoutColumn) => void
  startResize: (e: PointerEvent, col: LayoutColumn) => void
  resetWidth: (col: LayoutColumn) => void
  toggleAll: (checked: boolean) => void
  slots: Slots
}
export const TABLE_CTX: InjectionKey<TableCtx> = Symbol('dt-table-ctx')
