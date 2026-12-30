/**
 * 列虚拟化：对"可横向滚动的列"做窗口化，固定列始终渲染。
 * 返回需要渲染的区间 [first, last]（含），以及被跳过部分的总宽度（用首 / 尾列的 margin 补齐，保持每个单元格的真实位置）。
 */
export interface ColWindow {
  first: number
  last: number
  skipL: number
  skipR: number
}

export function computeColumnWindow(
  widths: number[],
  leftFixed: number,
  scrollLeft: number,
  viewportW: number,
  overscanPx: number,
): ColWindow {
  const n = widths.length
  if (!n) return { first: 0, last: -1, skipL: 0, skipR: 0 }
  const lo = scrollLeft - overscanPx
  const hi = scrollLeft + viewportW + overscanPx
  let x = leftFixed
  let first = -1
  let last = -1
  let skipL = 0
  let skipR = 0
  for (let i = 0; i < n; i++) {
    const end = x + widths[i]
    if (end <= lo) {
      skipL += widths[i]
    } else if (x >= hi) {
      skipR += widths[i]
    } else {
      if (first < 0) first = i
      last = i
    }
    x = end
  }
  if (first < 0) return { first: 0, last: -1, skipL: 0, skipR: 0 } // 理论上不会出现（视口总覆盖某些列）
  return { first, last, skipL, skipR }
}
