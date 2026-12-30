import { createWorkerHost, type ToWorker } from '@/components/DataTable/utils/workerCore'
import type { WorkerLike } from '@/components/DataTable/utils/workerClient'

/** 进程内假 Worker：走真实的宿主逻辑，并用 structuredClone 模拟跨线程拷贝 / transfer */
export function fakeWorker(opts: { failRuns?: boolean } = {}): WorkerLike & { log: string[] } {
  const w: any = { onmessage: null, onerror: null, log: [] as string[] }
  const host = createWorkerHost((msg, transfer) => {
    setTimeout(() => w.onmessage?.({ data: structuredClone(msg, { transfer }) }), 1)
  })
  w.postMessage = (m: ToWorker, transfer: Transferable[] = []) => {
    w.log.push(m.t)
    if (opts.failRuns && m.t === 'run') {
      setTimeout(() => w.onmessage?.({ data: { t: 'error', req: m.req, message: '模拟的 Worker 内部错误' } }), 1)
      return
    }
    const copy = structuredClone(m, { transfer })
    queueMicrotask(() => host(copy))
  }
  w.terminate = () => {}
  return w
}
