/// <reference lib="webworker" />
import { createWorkerHost, type ToWorker } from './workerCore'

const host = createWorkerHost((msg, transfer) => (self as unknown as Worker).postMessage(msg, transfer))
self.onmessage = (e: MessageEvent<ToWorker>) => host(e.data)
