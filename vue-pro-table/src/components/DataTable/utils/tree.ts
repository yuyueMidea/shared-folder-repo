import type { RowKey } from '../types'

export interface TreeViewOptions {
  getChildren: (row: any) => readonly any[] | undefined
  /** 筛选谓词：节点自身命中，或有命中的后代，则保留 */
  pred: ((row: any) => boolean) | null
  /** 同级排序 */
  sortFn: ((rows: readonly any[]) => readonly any[]) | null
}
export interface TreeView {
  roots: readonly any[]
  childrenOf: (row: any) => readonly any[] | undefined
}

/**
 * 在不拷贝行对象的前提下，得到"筛选 + 同级排序"后的树视图：
 * 只有发生了筛选或排序，才会为受影响的节点生成新的子数组（identity Map）。
 */
export function buildTreeView(roots: readonly any[], opt: TreeViewOptions): TreeView {
  const { getChildren, pred, sortFn } = opt
  if (!pred && !sortFn) return { roots, childrenOf: getChildren }

  const kidsOf = new Map<any, readonly any[]>()
  const visit = (row: any): boolean => {
    const kids = getChildren(row)
    let kept: any[] | undefined
    if (kids && kids.length) {
      kept = []
      for (const k of kids) if (visit(k)) kept.push(k)
      if (sortFn && kept.length > 1) kept = sortFn(kept) as any[]
      kidsOf.set(row, kept)
    }
    if (!pred) return true
    return pred(row) || (kept !== undefined && kept.length > 0)
  }

  let top: any[] = []
  for (const r of roots) if (visit(r)) top.push(r)
  if (sortFn && top.length > 1) top = sortFn(top) as any[]
  return { roots: top, childrenOf: (row) => kidsOf.get(row) ?? undefined }
}

export interface FlatTree {
  rows: any[]
  depths: number[]
  hasKids: boolean[]
}

/** 迭代式先序展开（避免深树递归爆栈）。isExpanded 决定是否进入子节点 */
export function flattenTree(
  roots: readonly any[],
  childrenOf: (row: any) => readonly any[] | undefined,
  isExpanded: (row: any) => boolean,
  hasKidsOf: (row: any) => boolean,
): FlatTree {
  const rows: any[] = []
  const depths: number[] = []
  const hasKids: boolean[] = []
  const stack: Array<{ list: readonly any[]; i: number; depth: number }> = [{ list: roots, i: 0, depth: 0 }]
  while (stack.length) {
    const top = stack[stack.length - 1]
    if (top.i >= top.list.length) {
      stack.pop()
      continue
    }
    const row = top.list[top.i++]
    rows.push(row)
    depths.push(top.depth)
    hasKids.push(hasKidsOf(row))
    if (isExpanded(row)) {
      const kids = childrenOf(row)
      if (kids && kids.length) stack.push({ list: kids, i: 0, depth: top.depth + 1 })
    }
  }
  return { rows, depths, hasKids }
}

/** 导出用：不管展开状态，完整先序遍历 */
export function* walkTree(roots: readonly any[], childrenOf: (row: any) => readonly any[] | undefined): Generator<any> {
  const stack: Array<{ list: readonly any[]; i: number }> = [{ list: roots, i: 0 }]
  while (stack.length) {
    const top = stack[stack.length - 1]
    if (top.i >= top.list.length) {
      stack.pop()
      continue
    }
    const row = top.list[top.i++]
    yield row
    const kids = childrenOf(row)
    if (kids && kids.length) stack.push({ list: kids, i: 0 })
  }
}

export type KeyOf = (row: any) => RowKey
