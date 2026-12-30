// 在 Node worker_threads 里运行"浏览器 Worker 产物"：补齐 self / postMessage / onmessage 语义
import { parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'

globalThis.self = globalThis
globalThis.postMessage = (msg, transfer) => parentPort.postMessage(msg, transfer)
parentPort.on('message', (data) => globalThis.onmessage?.({ data }))
await import(pathToFileURL(workerData.file).href)
