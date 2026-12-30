import { describe, expect, it } from 'vitest'
import { HeightModel } from '@/components/DataTable/utils/virtual'
import { computeScale, shiftFor, toBodyScroll, toScrollTop } from '@/components/DataTable/utils/scale'
import { computeColumnWindow } from '@/components/DataTable/utils/columnWindow'
import { VarHeights } from '@/components/DataTable/utils/varHeight'
import { BlockCache, createWindowRows } from '@/components/DataTable/utils/blockCache'

describe('滚动条缩放映射', () => {
  it('未超限时不缩放', () => {
    expect(computeScale(4_000_000, 10_000_000, 400)).toEqual({ k: 1, height: 4_000_000 })
    expect(shiftFor(12345, 1)).toBe(0)
  })
  it('超限时首尾都能精确到达，且可见行总在视口内', () => {
    const rows = 5_000_000
    const m = new HeightModel(rows, 40)
    const vp = 400
    const { k, height } = computeScale(m.total, 10_000_000, vp)
    expect(height).toBe(10_000_000)
    expect(k).toBeGreaterThan(20)
    // 顶部
    expect(m.indexAt(toBodyScroll(0, k))).toBe(0)
    // 底部：scrollTop 最大值 = height - vp
    const bottom = toBodyScroll(height - vp, k)
    expect(bottom).toBeCloseTo(m.total - vp, 3)
    expect(m.indexAt(bottom + vp - 1)).toBe(rows - 1)
    // 任意位置：对应行被平移后，落在 [scrollTop, scrollTop+vp] 内
    for (const st of [0, 1, 777_777, 5_000_000, height - vp]) {
      const idx = m.indexAt(toBodyScroll(st, k))
      const y = m.offsetOf(idx) + shiftFor(st, k)
      expect(y).toBeGreaterThanOrEqual(st - 40)
      expect(y).toBeLessThanOrEqual(st + vp)
    }
    expect(toScrollTop(toBodyScroll(123456, k), k)).toBeCloseTo(123456, 6)
  })
})

describe('列窗口', () => {
  const widths = Array.from({ length: 200 }, () => 100)
  it('只返回视口附近的列，并给出两侧被跳过的宽度', () => {
    const w = computeColumnWindow(widths, 120, 5000, 1000, 200)
    expect(w.last - w.first + 1).toBeLessThanOrEqual(16)
    expect(w.skipL).toBe(w.first * 100)
    expect(w.skipR).toBe((199 - w.last) * 100)
    expect(w.skipL + w.skipR + (w.last - w.first + 1) * 100).toBe(20000)
  })
  it('滚动到最左 / 最右', () => {
    expect(computeColumnWindow(widths, 120, 0, 1000, 100).first).toBe(0)
    expect(computeColumnWindow(widths, 120, 19000, 1000, 100).last).toBe(199)
    expect(computeColumnWindow([], 0, 0, 100, 0).last).toBe(-1)
  })
})

describe('Fenwick 变高行模型', () => {
  it('与朴素前缀和完全一致（随机修正高度）', () => {
    const n = 5000
    let seed = 3
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    const hs = Array.from({ length: n }, () => 20 + Math.floor(rnd() * 100))
    const v = new VarHeights(n, (i) => hs[i])
    const naive = (i: number) => hs.slice(0, i).reduce((a, b) => a + b, 0)
    for (let t = 0; t < 300; t++) {
      const i = Math.floor(rnd() * n)
      const h = 20 + Math.floor(rnd() * 200)
      expect(v.set(i, h)).toBe(h - hs[i])
      hs[i] = h
    }
    for (const i of [0, 1, 2, 17, 999, 4999, 5000]) expect(v.prefix(i)).toBe(naive(i))
    expect(v.total).toBe(naive(n))
    for (let t = 0; t < 500; t++) {
      const y = Math.floor(rnd() * (v.total + 100)) - 10
      let expected = 0
      for (let i = 0, acc = 0; i < n; i++) { if (acc <= y) expected = i; acc += hs[i] }
      expect(v.indexAt(y)).toBe(y <= 0 ? 0 : expected)
    }
    const view = v.view()
    expect(view.count).toBe(n)
    expect(view.offsetOf(10)).toBe(naive(10))
    expect(view.heightOf(10)).toBe(hs[10])
  })
  it('空与单行', () => {
    expect(new VarHeights(0, () => 1).indexAt(50)).toBe(0)
    const one = new VarHeights(1, () => 40)
    expect(one.total).toBe(40)
    expect(one.indexAt(1000)).toBe(0)
  })
})

describe('块缓存与稀疏视图', () => {
  it('needed / evict(LRU，保护窗口内的块) / abortOutside', () => {
    const c = new BlockCache<number>(100, 3)
    expect(c.needed(250, 330, 1000, 1)).toEqual([1, 2, 3, 4])
    expect(c.needed(0, 50, 0)).toEqual([0])
    for (let b = 0; b < 5; b++) c.set(b, Array(100).fill(b))
    c.touch(0)
    const removed = c.evict(new Set([4]))
    expect(removed).toEqual([1, 2]) // 最久未用的两块；0 被 touch、4 被保护
    expect([...c.blocks.keys()].sort()).toEqual([0, 3, 4])
    const ac = new AbortController()
    c.pending.set(9, ac)
    c.abortOutside(new Set([0]))
    expect(ac.signal.aborted).toBe(true)
    expect(c.pending.size).toBe(0)
  })
  it('Proxy 视图：length 为总行数，未加载返回 undefined，不分配大数组', () => {
    const c = new BlockCache<{ id: number }>(10, 5)
    c.set(2, Array.from({ length: 10 }, (_, i) => ({ id: 20 + i })))
    const rows = createWindowRows(c, () => 5_000_000)
    expect(rows.length).toBe(5_000_000)
    expect(rows[25]).toEqual({ id: 25 })
    expect(rows[3]).toBeUndefined()
    expect(rows.find((r: any) => r.id === 29)).toEqual({ id: 29 })
    expect(rows.filter(() => true).length).toBe(10)
    expect(rows.slice(18, 22).map((r: any) => r.id)).toEqual([20, 21])
  })
})
