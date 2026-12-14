/** 生成 10 万行样例文件，用于用第三方库（Python openpyxl）交叉验证 xlsx 的合法性：npm run export:sample */
import { writeFileSync } from 'node:fs'
import { MemorySink, exportTo } from '../src/components/DataTable/utils/export'
import { generateEmployees } from '../src/demo/mock'

const rows = generateEmployees(100_000)
const cols = [
  { key: 'id', title: 'ID', get: (r: any) => r.id },
  { key: 'name', title: '姓名', get: (r: any) => r.name },
  { key: 'department', title: '部门', get: (r: any) => r.department },
  { key: 'salary', title: '月薪', get: (r: any) => r.salary },
  { key: 'vip', title: 'VIP', get: (r: any) => r.vip },
  { key: 'createdAt', title: '入职日期', get: (r: any) => r.createdAt },
]
async function* src() {
  for (let i = 0; i < rows.length; i += 5000) yield rows.slice(i, i + 5000)
}
const out = process.argv[2] ?? '/tmp/sample'
for (const format of ['xlsx', 'csv'] as const) {
  const sink = new MemorySink()
  const t = performance.now()
  const res = await exportTo(sink, { format, columns: cols, source: src() })
  writeFileSync(`${out}.${format}`, sink.concat())
  console.log(format, res.rows, 'rows', (res.bytes / 1048576).toFixed(2), 'MB', Math.round(performance.now() - t), 'ms')
}
