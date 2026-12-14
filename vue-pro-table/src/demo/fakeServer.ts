import type { PersistAdapter, SavedView, ViewStore } from '@/components/DataTable/types'

/**
 * 用 localStorage + 延迟模拟"服务端存储"，演示异步适配器。
 * 真实项目用 createHttpAdapter / createHttpViewStore 即可，接口形态完全一致。
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const NS = 'fake-server:'

export function createFakeServerAdapter(latency = 600): PersistAdapter {
  return {
    async load(key) {
      await sleep(latency)
      return localStorage.getItem(NS + key)
    },
    async save(key, value) {
      await sleep(latency / 2)
      localStorage.setItem(NS + key, value)
    },
    async remove(key) {
      await sleep(latency / 2)
      localStorage.removeItem(NS + key)
    },
  }
}

export function createFakeServerViewStore(name: string, latency = 300): ViewStore {
  const key = `${NS}views:${name}`
  const read = (): SavedView[] => JSON.parse(localStorage.getItem(key) ?? '[]')
  return {
    async list() {
      await sleep(latency)
      return read()
    },
    async save(view) {
      await sleep(latency)
      const list = read()
      if (view.isDefault) list.forEach((v) => (v.isDefault = false))
      const i = list.findIndex((v) => v.id === view.id)
      if (i >= 0) list[i] = view
      else list.push(view)
      localStorage.setItem(key, JSON.stringify(list))
      return view
    },
    async remove(id) {
      await sleep(latency)
      localStorage.setItem(key, JSON.stringify(read().filter((v) => v.id !== id)))
    },
  }
}
