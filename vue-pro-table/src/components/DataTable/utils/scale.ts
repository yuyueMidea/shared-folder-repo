/**
 * 超大数据量：滚动条缩放映射。
 * 浏览器对单个元素高度有上限（Chrome ≈ 3355 万 px，Firefox ≈ 1790 万 px）。
 * 当内容总高度 total 超过 maxHeight 时，把容器高度限制为 maxHeight，
 * 并用系数 k = (total - 视口) / (maxHeight - 视口) 把 scrollTop 映射到"真实"滚动位置：
 *   bodyScroll = scrollTop * k
 * 行仍按真实偏移定位，再整体平移 shift = scrollTop - bodyScroll，使对应的行落在可视区内。
 * 滚到最底时 bodyScroll 恰好等于 total - 视口，首尾都能精确到达。
 */
export interface Scale {
  k: number
  /** 实际撑开的容器高度 */
  height: number
}

export function computeScale(total: number, maxHeight: number, viewport: number): Scale {
  if (total <= maxHeight) return { k: 1, height: total }
  return { k: (total - viewport) / Math.max(1, maxHeight - viewport), height: maxHeight }
}
export const toBodyScroll = (scrollTop: number, k: number) => scrollTop * k
export const toScrollTop = (bodyY: number, k: number) => bodyY / k
/** 行容器需要施加的纵向平移（k = 1 时为 0） */
export const shiftFor = (scrollTop: number, k: number) => (k === 1 ? 0 : scrollTop - scrollTop * k)
