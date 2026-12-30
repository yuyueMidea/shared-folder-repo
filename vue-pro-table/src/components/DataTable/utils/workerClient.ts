import { extractColumn, extractForSort, type ColPayload, type ColumnarSpec, type Repr } from './columnar'
import type { FromWorker, ToWorker } from './workerCore'
import type { SortMeta } from './sortCore'

export interface WorkerLike {
  postMessage(msg: any, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((e: { data: any }) => void) | null
  onerror: ((e: any) => void) | null
}
export type WorkerFactory = () => WorkerLike | null

/** 默认工厂：Vite 会把这个 URL 构造识别为 Worker 入口并单独打包 */
export const defaultWorkerFactory: WorkerFactory = () => {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./sort.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike
}

export interface RunRequest {
  /** 数据集版本：变化时 Worker 里缓存的列全部作废 */
  stamp: number
  n: number
  /** 需要的列（ck = `${key}|${repr}`）→ 如何抽取 */
  needs: Array<{ ck: string; extract: () => ColPayload }>
  spec: ColumnarSpec
}
export interface RunResult {
  idx: Uint32Array
  meta: SortMeta
  ms: number
}

/** 把列的抽取方式编码进 ck，供两端对齐 */
export const colKey = (key: string, repr: Repr | 'sort') => `${key}|${repr}`
export const keyOfCk = (ck: string) => ck.slice(0, ck.lastIndexOf('|'))
export { extractColumn, extractForSort }

export class SortWorkerClient {
  private worker: WorkerLike | null = null
  private stamp = -1
  private sent = new Set<string>()
  private pending = new Map<number, { resolve: (r: RunResult) => void; reject: (e: Error) => void }>()
  private seq = 0
  private idSeq = 0
  private datasetId = 0

  constructor(private factory: WorkerFactory) {}

  /** 能否创建 Worker */
  get available(): boolean {
    try {
      return !!this.ensure()
    } catch {
      return false
    }
  }

  private ensure(): WorkerLike | null {
    if (this.worker) return this.worker
    const w = this.factory()
    if (!w) return null
    w.onmessage = (e) => this.onMessage(e.data as FromWorker)
    w.onerror = (e) => this.failAll(new Error(e?.message ?? 'Worker 错误'))
    this.worker = w
    return w
  }

  private onMessage(m: FromWorker) {
    const p = this.pending.get(m.req)
    if (!p) return
    this.pending.delete(m.req)
    if (m.t === 'result') p.resolve({ idx: m.idx, meta: m.meta, ms: m.ms })
    else if (m.t === 'skipped') p.reject(new Error('skipped'))
    else p.reject(new Error(m.message))
  }
  private failAll(e: Error) {
    for (const p of this.pending.values()) p.reject(e)
    this.pending.clear()
  }

  /** 某些列的值被原地修改后，让它们下次运行时重新发送 */
  invalidate(keys?: string[]) {
    if (!keys) return this.sent.clear()
    const set = new Set(keys)
    for (const ck of [...this.sent]) if (set.has(keyOfCk(ck))) this.sent.delete(ck)
  }

  run(req: RunRequest): Promise<RunResult> {
    const w = this.ensure()
    if (!w) return Promise.reject(new Error('Worker 不可用'))
    if (req.stamp !== this.stamp) {
      this.stamp = req.stamp
      this.datasetId = ++this.idSeq
      this.sent.clear()
      w.postMessage({ t: 'data', id: this.datasetId, n: req.n } satisfies ToWorker)
    }
    const cols: Array<{ ck: string; p: ColPayload }> = []
    const transfer: Transferable[] = []
    for (const need of req.needs) {
      if (this.sent.has(need.ck)) continue
      const p = need.extract()
      cols.push({ ck: need.ck, p })
      if (p.f64) transfer.push(p.f64.buffer)
      this.sent.add(need.ck)
    }
    if (cols.length) w.postMessage({ t: 'cols', id: this.datasetId, cols } satisfies ToWorker, transfer)
    const reqId = ++this.seq
    return new Promise<RunResult>((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject })
      w.postMessage({ t: 'run', id: this.datasetId, req: reqId, spec: req.spec } satisfies ToWorker)
    })
  }

  dispose() {
    this.failAll(new Error('disposed'))
    this.worker?.terminate()
    this.worker = null
    this.sent.clear()
    this.stamp = -1
  }
}
