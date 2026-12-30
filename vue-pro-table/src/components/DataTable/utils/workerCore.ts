/** Worker 内的消息处理（纯函数，便于在 Node / 测试里直接驱动） */
import { runColumnar, toColData, type ColData, type ColPayload, type ColumnarSpec } from './columnar'
import type { SortMeta } from './sortCore'

export type ToWorker =
  | { t: 'data'; id: number; n: number }
  | { t: 'cols'; id: number; cols: Array<{ ck: string; p: ColPayload }> }
  | { t: 'run'; id: number; req: number; spec: ColumnarSpec }

export type FromWorker =
  | { t: 'result'; req: number; idx: Uint32Array; meta: SortMeta; ms: number }
  | { t: 'error'; req: number; message: string }
  | { t: 'skipped'; req: number }

interface State {
  id: number
  n: number
  cols: Map<string, ColData>
}
export const createWorkerState = (): State => ({ id: -1, n: 0, cols: new Map() })

export function handleMessage(state: State, m: ToWorker): { msg: FromWorker; transfer: Transferable[] } | null {
  switch (m.t) {
    case 'data':
      state.id = m.id
      state.n = m.n
      state.cols = new Map()
      return null
    case 'cols':
      if (m.id !== state.id) return null // 过期数据集
      for (const c of m.cols) state.cols.set(c.ck, toColData(c.p))
      return null
    case 'run': {
      if (m.id !== state.id) return { msg: { t: 'error', req: m.req, message: 'stale dataset' }, transfer: [] }
      const t0 = performance.now()
      try {
        const { idx, meta } = runColumnar(state.cols, state.n, m.spec)
        return { msg: { t: 'result', req: m.req, idx, meta, ms: performance.now() - t0 }, transfer: [idx.buffer] }
      } catch (e) {
        return { msg: { t: 'error', req: m.req, message: e instanceof Error ? e.message : String(e) }, transfer: [] }
      }
    }
  }
}

/**
 * Worker 宿主：数据 / 列消息立即处理；run 消息延后一拍并只保留最新一条，
 * 用户连续点击排序时，中间过期的计算直接跳过（回复 skipped）。
 */
export function createWorkerHost(
  post: (msg: FromWorker, transfer: Transferable[]) => void,
  schedule: (fn: () => void) => void = (fn) => void setTimeout(fn, 0),
) {
  const state = createWorkerState()
  let latest: Extract<ToWorker, { t: 'run' }> | null = null
  let scheduled = false
  const drain = () => {
    scheduled = false
    const m = latest
    latest = null
    if (!m) return
    const r = handleMessage(state, m)
    if (r) post(r.msg, r.transfer)
  }
  return (m: ToWorker) => {
    if (m.t !== 'run') {
      const r = handleMessage(state, m)
      if (r) post(r.msg, r.transfer)
      return
    }
    if (latest) post({ t: 'skipped', req: latest.req }, [])
    latest = m
    if (!scheduled) {
      scheduled = true
      schedule(drain)
    }
  }
}
