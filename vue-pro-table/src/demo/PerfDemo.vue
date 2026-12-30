<script setup lang="ts">
import { nextTick, ref, shallowRef } from 'vue'
import { DataTable } from '@/components/DataTable'
import { createColumns } from './columns'
import { generateEmployees, type Employee } from './mock'
import { countDomNodes, measureScroll, memoryMB, nextFrame, twoFrames } from './benchmark'

const columns = createColumns()
const rows = shallowRef<Employee[]>([])
const virtual = ref(true)
const tableRef = ref<InstanceType<typeof DataTable>>()
const wrapRef = ref<HTMLElement>()
const busy = ref(false)
const results = ref<Array<Record<string, string | number>>>([])
const status = ref('选择数据量后点击“运行基准测试”。')

const sizes = [10000, 100000, 500000]
const useWorker = ref(true)
const workerRows = ref<Array<Record<string, string | number>>>([])
const size = ref(100000)

const scroller = () => wrapRef.value!.querySelector<HTMLElement>('.dt-scroller')!

async function runOnce(n: number, isVirtual: boolean) {
  virtual.value = isVirtual
  rows.value = []
  await twoFrames()

  const g0 = performance.now()
  const data = generateEmployees(n)
  const genMs = performance.now() - g0

  // 首次渲染：从赋值数据到浏览器完成两帧绘制
  const r0 = performance.now()
  rows.value = data
  await nextTick()
  await twoFrames()
  const renderMs = performance.now() - r0

  const stats = tableRef.value!.getStats()
  const dom = countDomNodes(wrapRef.value!)

  // 排序 / 筛选管线耗时
  tableRef.value!.setSorts([{ key: 'name', order: 'asc' }])
  await nextTick()
  const sortMs = tableRef.value!.getStats().sortMs
  tableRef.value!.setSorts([{ key: 'department', order: 'asc' }, { key: 'salary', order: 'desc' }])
  await nextTick()
  const multiSortMs = tableRef.value!.getStats().sortMs
  tableRef.value!.setSorts([])
  tableRef.value!.setFilter({
    logic: 'and',
    conditions: [
      { id: 'a', field: 'salary', operator: 'gt', value: 20000 },
      { id: 'b', field: 'name', operator: 'contains', value: '王' },
    ],
  })
  await nextTick()
  const filterMs = tableRef.value!.getStats().filterMs
  tableRef.value!.setFilter({ logic: 'and', conditions: [] })
  await nextTick()
  await twoFrames()

  const scroll = await measureScroll(scroller(), 3000, 600)
  return {
    模式: isVirtual ? '虚拟滚动' : '全量渲染',
    行数: n,
    '生成数据(ms)': Math.round(genMs),
    '首次渲染(ms)': Math.round(renderMs),
    '渲染行数': stats.rendered,
    'DOM 节点': dom,
    '排序(ms)': Math.round(sortMs),
    '多列排序(ms)': Math.round(multiSortMs),
    '筛选(ms)': Math.round(filterMs),
    '滚动 FPS': scroll.fps,
    'P95 帧(ms)': scroll.p95FrameMs,
    '长帧(>50ms)': scroll.longFrames,
    '内存(MB)': memoryMB() ?? 'n/a',
  }
}

async function run(withContrast: boolean) {
  busy.value = true
  try {
    status.value = `测试中：${size.value.toLocaleString()} 行 · 虚拟滚动…`
    results.value.unshift(await runOnce(size.value, true))
    if (withContrast) {
      const n = Math.min(size.value, 10000) // 全量渲染超过万行会明显卡死，故限制
      status.value = `对照组：${n.toLocaleString()} 行 · 全量渲染（可能卡顿数秒）…`
      await twoFrames()
      results.value.unshift(await runOnce(n, false))
    }
    status.value = '完成。可点击“复制 JSON”保存结果。'
  } finally {
    busy.value = false
  }
}
/** 对比：同一份数据、同一次排序，分别在主线程 / Worker 里完成，记录"页面最长一次卡住的时间" */
async function compareWorker() {
  busy.value = true
  try {
    const n = Math.max(size.value, 300000)
    virtual.value = true
    rows.value = []
    await twoFrames()
    rows.value = generateEmployees(n)
    await nextTick()
    await twoFrames()
    for (const mode of [false, true]) {
      useWorker.value = mode
      tableRef.value!.setSorts([])
      await nextTick()
      await twoFrames()
      let maxGap = 0
      let last = performance.now()
      let alive = true
      const loop = (now: number) => {
        maxGap = Math.max(maxGap, now - last)
        last = now
        if (alive) requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
      const t0 = performance.now()
      tableRef.value!.setSorts([{ key: 'name', order: 'asc' }, { key: 'salary', order: 'desc' }])
      await nextTick()
      while (tableRef.value!.getStats().computing) await nextFrame()
      await twoFrames()
      const wall = performance.now() - t0
      alive = false
      workerRows.value.unshift({
        排序方式: mode ? 'Web Worker' : '主线程',
        行数: n,
        '总耗时(ms)': Math.round(wall),
        '页面最长卡顿(ms)': Math.round(maxGap),
        '估计掉帧数(按 16.7ms)': Math.max(0, Math.round(maxGap / 16.7) - 1),
      })
      status.value = `${mode ? 'Worker' : '主线程'}完成：总耗时 ${Math.round(wall)} ms，最长卡顿 ${Math.round(maxGap)} ms`
    }
  } finally {
    busy.value = false
  }
}
function copy() {
  navigator.clipboard?.writeText(JSON.stringify(results.value, null, 2))
  status.value = '已复制到剪贴板'
}
</script>

<template>
  <div class="panel">
    <h3>浏览器内基准测试</h3>
    <div class="row">
      <span>数据量</span>
      <select v-model.number="size" :disabled="busy">
        <option v-for="n in sizes" :key="n" :value="n">{{ n.toLocaleString() }}</option>
      </select>
      <button class="primary" :disabled="busy" @click="run(false)">运行基准测试</button>
      <button :disabled="busy" @click="run(true)">运行 + 全量渲染对照（1 万行）</button>
      <button :disabled="busy" @click="compareWorker">Worker 对比（≥30 万行排序）</button>
      <button :disabled="!results.length" @click="copy">复制 JSON</button>
      <button :disabled="!results.length || busy" @click="results = []">清空</button>
    </div>
    <div class="muted" style="margin-top: 6px">{{ status }}</div>
    <p class="muted" style="margin: 6px 0 0">
      建议使用无痕窗口 + 关闭扩展，并在 <code>npm run build && npm run preview</code> 的生产构建下测试；开发模式的 Vue 校验会拉低数据。
    </p>
  </div>

  <div v-if="results.length" class="panel" style="overflow: auto">
    <table>
      <thead>
        <tr><th v-for="k in Object.keys(results[0])" :key="k">{{ k }}</th></tr>
      </thead>
      <tbody>
        <tr v-for="(r, i) in results" :key="i">
          <td v-for="(v, k) in r" :key="k" :class="{ num: typeof v === 'number' }">{{ typeof v === 'number' ? v.toLocaleString() : v }}</td>
        </tr>
      </tbody>
    </table>
  </div>

  <div v-if="workerRows.length" class="panel" style="overflow: auto">
    <h3>主线程 vs Web Worker（同一次 姓名↑ + 月薪↓ 排序）</h3>
    <table>
      <thead><tr><th v-for="k in Object.keys(workerRows[0])" :key="k">{{ k }}</th></tr></thead>
      <tbody><tr v-for="(r, i) in workerRows" :key="i"><td v-for="(v, k) in r" :key="k" :class="{ num: typeof v === 'number' }">{{ typeof v === 'number' ? v.toLocaleString() : v }}</td></tr></tbody>
    </table>
  </div>

  <div ref="wrapRef">
    <DataTable
      ref="tableRef"
      :columns="columns"
      :data="rows"
      row-key="id"
      :height="520"
      :virtual="virtual"
      :pagination="false"
      :sort-worker="useWorker"
      selectable
    />
  </div>
</template>
