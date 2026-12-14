import type { SelectOption, TableQuery } from '@/components/DataTable/types'
import { filterRows, sortRows } from '@/components/DataTable/utils/data'
import type { ColumnDef } from '@/components/DataTable/types'

export interface Employee {
  id: number
  name: string
  email: string
  department: string
  status: 'active' | 'pending' | 'disabled'
  age: number
  salary: number
  score: number
  city: string
  createdAt: string
  vip: boolean
  progress: number
  profile: { level: string }
}

export const departmentOptions: SelectOption[] = ['研发', '产品', '设计', '市场', '销售', '运营', '财务', '人事'].map((v) => ({ label: v, value: v }))
export const statusOptions: SelectOption[] = [
  { label: '在职', value: 'active' },
  { label: '待入职', value: 'pending' },
  { label: '已停用', value: 'disabled' },
]
const surnames = '王李张刘陈杨黄赵周吴徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾萧田董潘袁蔡蒋余于杜叶程魏苏吕丁'.split('')
const given = ['伟', '芳', '娜', '敏', '静', '丽', '强', '磊', '洋', '艳', '勇', '军', '杰', '娟', '涛', '明', '超', '秀英', '霞', '平', '刚', '桂英', '嘉怡', '子轩', '雨桐', '浩然', '思远', '梓涵']
const cities = ['上海', '北京', '深圳', '杭州', '成都', '广州', '武汉', '西安', '南京', '重庆', '高雄', '台北']
const levels = ['P4', 'P5', 'P6', 'P7', 'P8', 'M1', 'M2']

/** 带种子的伪随机数，保证每次生成的数据一致，便于对比测试 */
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function generateEmployees(n: number, seed = 42): Employee[] {
  const rnd = mulberry32(seed)
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)]
  const base = Date.UTC(2018, 0, 1)
  const span = 365 * 8
  const out = new Array<Employee>(n)
  for (let i = 0; i < n; i++) {
    const name = pick(surnames) + pick(given)
    const r = rnd()
    out[i] = {
      id: i + 1,
      name,
      email: `user${i + 1}@example.com`,
      department: pick(departmentOptions).value as string,
      status: r < 0.7 ? 'active' : r < 0.85 ? 'pending' : 'disabled',
      age: 20 + Math.floor(rnd() * 40),
      salary: 6000 + Math.floor(rnd() * 400) * 100,
      score: Math.round(rnd() * 1000) / 10,
      city: pick(cities),
      createdAt: new Date(base + Math.floor(rnd() * span) * 86400000).toISOString().slice(0, 10),
      vip: rnd() < 0.12,
      progress: Math.floor(rnd() * 101),
      profile: { level: pick(levels) },
    }
  }
  return out
}

/** 用同一套 filter/sort 函数模拟后端，并加入网络延迟 */
export function mockServer(
  all: readonly Employee[],
  q: TableQuery,
  columns: ColumnDef[],
  latency = 300,
): Promise<{ rows: Employee[]; total: number }> {
  const map = new Map(columns.map((c) => [c.key, c]))
  return new Promise((resolve) => {
    setTimeout(() => {
      const f = filterRows(all, q.filter, map)
      const s = sortRows(f, q.sorts, map)
      const start = (q.page - 1) * q.pageSize
      resolve({ rows: s.slice(start, start + q.pageSize) as Employee[], total: s.length })
    }, latency)
  })
}
