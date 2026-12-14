import type { RowKey } from '../types'

/**
 * 行拖拽排序的纯函数：返回移动后的新数组（不修改入参）。
 * 找不到 key 或移动后位置不变时，返回原数组引用。
 */
export function reorderByKey<T>(
  data: readonly T[],
  getKey: (row: T) => RowKey,
  fromKey: RowKey,
  targetKey: RowKey,
  position: 'before' | 'after',
): readonly T[] {
  if (fromKey === targetKey) return data
  const from = data.findIndex((r) => getKey(r) === fromKey)
  if (from < 0) return data
  const next = data.slice()
  const [item] = next.splice(from, 1)
  const target = next.findIndex((r) => getKey(r) === targetKey)
  if (target < 0) return data
  next.splice(position === 'after' ? target + 1 : target, 0, item)
  return next
}
