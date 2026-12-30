/**
 * 端到端验证"构建产物"：npm run build && npm run verify:worker
 * 1. 在真实线程（worker_threads）里运行打包后的 sort.worker；走真实的结构化克隆与 transfer；
 * 2. 50 万行：对比 Worker 结果与主线程 sortRows 的结果；
 * 3. 测量主线程在"Worker 计算期间"与"同步排序期间"被阻塞的最长时间。
 */
import { readdirSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { extractForSort, extractColumn } from '../src/components/DataTable/utils/columnar'
import { createAccessor, sortRows } from '../src/components/DataTable/utils/data'
import { generateEmployees } from '../src/demo/mock'
import type { ColumnDef } from '../src/components/DataTable/types'

const dist = resolve(fileURLToPath(new URL('..', import.meta.url)), 'dist/assets')
const file = readdirSync(dist).find((f) => /^sort\.worker.*\.js$/.test(f))
if (!file) throw new Error('未找到构建产物 dist/assets/sort.worker-*.js，请先 npm run build')
const worker = new Worker(fileURLToPath(new URL('./worker-shim.mjs', import.meta.url)), { workerData: { file: resolve(dist, file) } })

const N = 500_000
const rows = generateEmployees(N, 99)
const cols = new Map<string, ColumnDef>([
  ['name', { key: 'name', title: '姓名', sortable: true }],
  ['salary', { key: 'salary', title: '月薪', sortable: true, filterType: 'number' }],
  ['department', { key: 'department', title: '部门', sortable: true }],
])

/** 监控事件循环：每 2ms 一个 tick，记录相邻 tick 的最大间隔 = 主线程被阻塞的最长时间 */
function monitor() {
  let last = performance.now()
  let max = 0
  const t = setInterval(() => {
    const now = performance.now()
    max = Math.max(max, now - last)
    last = now
  }, 2)
  return () => (clearInterval(t), Math.round(max))
}

let reqSeq = 0
const waiters = new Map<number, (m: any) => void>()
worker.on('message', (m) => waiters.get(m.req)?.(m))
worker.on('error', (e) => { console.error(e); process.exit(1) })
const runWorker = (id: number, spec: any) =>
  new Promise<any>((res) => {
    const req = ++reqSeq
    waiters.set(req, res)
    worker.postMessage({ t: 'run', id, req, spec })
  })

const id = 1
worker.postMessage({ t: 'data', id, n: N })
const t0 = performance.now()
const payloads = [
  { ck: 'name|sort', p: extractForSort(rows, createAccessor('name')) },
  { ck: 'salary|sort', p: extractForSort(rows, createAccessor('salary')) },
  { ck: 'department|sort', p: extractForSort(rows, createAccessor('department')) },
  { ck: 'salary|num', p: extractColumn(rows, createAccessor('salary'), 'num') },
]
const extractMs = Math.round(performance.now() - t0)
const transfer = payloads.flatMap((c) => (c.p.f64 ? [c.p.f64.buffer] : []))
const t1 = performance.now()
worker.postMessage({ t: 'cols', id, cols: payloads }, transfer as ArrayBuffer[])
const postMs = Math.round(performance.now() - t1) // 序列化 + 发送所占用的主线程时间

const results: Array<Record<string, string | number>> = []
const cases: Array<[string, any, Array<{ key: string; order: 'asc' | 'desc' }>]> = [
  ['中文单列 name↑', { filter: null, sorts: [{ ck: 'name|sort', dir: 1 }] }, [{ key: 'name', order: 'asc' }]],
  ['多列 dept↑ salary↓ name↑', { filter: null, sorts: [{ ck: 'department|sort', dir: 1 }, { ck: 'salary|sort', dir: -1 }, { ck: 'name|sort', dir: 1 }] }, [{ key: 'department', order: 'asc' }, { key: 'salary', order: 'desc' }, { key: 'name', order: 'asc' }]],
]
let allOk = true
for (const [name, spec, sorts] of cases) {
  const stopW = monitor()
  const tw = performance.now()
  const msg = await runWorker(id, spec)
  const workerTotal = Math.round(performance.now() - tw)
  await new Promise((r) => setTimeout(r, 15))
  const blockedWorker = stopW()
  if (msg.t !== 'result') throw new Error(msg.message)

  const stopS = monitor()
  await new Promise((r) => setTimeout(r, 5))
  const ts = performance.now()
  const expected = sortRows(rows, sorts, cols)
  const syncMs = Math.round(performance.now() - ts)
  await new Promise((r) => setTimeout(r, 15)) // 同步调用返回后，让监控 tick 一次才能记录到这段阻塞
  const blockedSync = stopS()

  const idx: Uint32Array = msg.idx
  let ok = idx.length === expected.length
  for (let i = 0; i < idx.length && ok; i += 997) ok = rows[idx[i]] === expected[i]
  for (let i = 0; i < 2000 && ok; i++) ok = rows[idx[i]] === expected[i] // 头部逐行
  allOk &&= ok
  results.push({
    场景: name, '结果一致': ok ? '✓' : '✗',
    'Worker 内计算(ms)': Math.round(msg.ms), 'Worker 往返总耗时(ms)': workerTotal,
    '主线程最长阻塞·Worker(ms)': blockedWorker, '同步排序耗时(ms)': syncMs, '主线程最长阻塞·同步(ms)': blockedSync,
  })
}
console.log(`数据 ${N.toLocaleString()} 行｜主线程抽取 4 列 ${extractMs} ms｜postMessage 序列化 ${postMs} ms（含 transfer）`)
console.table(results)
await worker.terminate()
if (!allOk) process.exit(1)
