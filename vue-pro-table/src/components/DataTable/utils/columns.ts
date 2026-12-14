import type { ColumnDef } from '../types'

export const isGroupDef = (d: ColumnDef) => !!d.children?.length

/**
 * 规范化列树：`fixed` 只在最外层生效，并向下继承；子列自己设置的 fixed 会被忽略。
 * 叶子列在 fixed 不变时保持引用不变。
 */
export function normalizeColumns(cols: ColumnDef[]): ColumnDef[] {
  const norm = (def: ColumnDef, inherited: ColumnDef['fixed'], top: boolean): ColumnDef => {
    const fixed = top ? def.fixed : inherited
    if (def.children?.length) {
      return { ...def, fixed, children: def.children.map((c) => norm(c, fixed, false)) }
    }
    return def.fixed === fixed ? def : { ...def, fixed }
  }
  return cols.map((c) => norm(c, undefined, true))
}

export function flattenLeaves(cols: ColumnDef[]): ColumnDef[] {
  const out: ColumnDef[] = []
  const walk = (list: ColumnDef[]) => {
    for (const c of list) {
      if (isGroupDef(c)) walk(c.children!)
      else out.push(c)
    }
  }
  walk(cols)
  return out
}

export const leavesOf = (def: ColumnDef): ColumnDef[] => (isGroupDef(def) ? flattenLeaves(def.children!) : [def])

/** 去掉不可见叶子，以及因此变空的分组 */
export function pruneTree(cols: ColumnDef[], visible: (leaf: ColumnDef) => boolean): ColumnDef[] {
  const out: ColumnDef[] = []
  for (const c of cols) {
    if (isGroupDef(c)) {
      const kids = pruneTree(c.children!, visible)
      if (kids.length) out.push({ ...c, children: kids })
    } else if (visible(c)) {
      out.push(c)
    }
  }
  return out
}

export function treeDepth(cols: ColumnDef[]): number {
  let d = 0
  for (const c of cols) d = Math.max(d, isGroupDef(c) ? 1 + treeDepth(c.children!) : 1)
  return d
}
