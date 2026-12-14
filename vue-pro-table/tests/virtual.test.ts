import { describe, expect, it } from 'vitest'
import { HeightModel, buildOffsets, computeRange } from '@/components/DataTable/utils/virtual'

describe('HeightModel（等高）', () => {
  const m = new HeightModel(100000, 40)
  it('总高度与偏移', () => {
    expect(m.total).toBe(4_000_000)
    expect(m.offsetOf(2500)).toBe(100_000)
    expect(m.heightOf(5)).toBe(40)
  })
  it('scrollTop → 行号', () => {
    expect(m.indexAt(0)).toBe(0)
    expect(m.indexAt(39)).toBe(0)
    expect(m.indexAt(40)).toBe(1)
    expect(m.indexAt(2_000_000)).toBe(50000)
    expect(m.indexAt(99_999_999)).toBe(99999) // 越界被夹紧
    expect(m.indexAt(-10)).toBe(0)
  })
})

describe('HeightModel（含展开行的不等高）', () => {
  // 第 3 行展开后高度 40+100，其余 40
  const offsets = buildOffsets(10, (i) => (i === 3 ? 140 : 40))
  const m = new HeightModel(10, 40, offsets)
  it('前缀和', () => {
    expect(m.total).toBe(9 * 40 + 140)
    expect(m.offsetOf(3)).toBe(120)
    expect(m.offsetOf(4)).toBe(260)
    expect(m.heightOf(3)).toBe(140)
  })
  it('二分定位落在展开行内部时仍返回该行', () => {
    expect(m.indexAt(119)).toBe(2)
    expect(m.indexAt(120)).toBe(3)
    expect(m.indexAt(259)).toBe(3)
    expect(m.indexAt(260)).toBe(4)
  })
  it('与线性扫描结果一致', () => {
    for (let y = 0; y < m.total + 50; y += 7) {
      let expected = 0
      for (let i = 0; i < 10; i++) if (offsets[i] <= y) expected = i
      expect(m.indexAt(y)).toBe(expected)
    }
  })
})

describe('computeRange', () => {
  const m = new HeightModel(100000, 40)
  it('只返回视口 + overscan', () => {
    const { start, end } = computeRange(m, 400_000, 400, 6)
    expect(start).toBe(10000 - 6)
    expect(end).toBe(10010 + 1 + 6)
    expect(end - start).toBeLessThan(30)
  })
  it('边界', () => {
    expect(computeRange(m, 0, 400, 6).start).toBe(0)
    expect(computeRange(m, 4_000_000, 400, 6).end).toBe(100000)
    expect(computeRange(new HeightModel(0, 40), 0, 400, 6)).toEqual({ start: 0, end: 0 })
  })
})
