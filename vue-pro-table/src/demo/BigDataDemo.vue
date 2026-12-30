<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { DataTable } from '@/components/DataTable'
import type { BlockQuery, ColumnDef } from '@/components/DataTable'

type Mode = 'huge' | 'infinite' | 'wide' | 'autoh'
const emptyData: any[] = []
const mode = ref<Mode>('huge')
const tableRef = ref<InstanceType<typeof DataTable>>()
const stats = ref<Record<string, any>>({})
const note = ref('')
let timer = 0
onMounted(() => (timer = window.setInterval(() => (stats.value = tableRef.value?.getStats() ?? {}), 400)))
onBeforeUnmount(() => clearInterval(timer))

/* ---------- ① 百万行客户端：缩放滚动 + Worker 排序 ---------- */
const depts = ['研发', '产品', '设计', '市场', '销售', '运营', '财务', '人事']
const surnames = '王李张刘陈杨黄赵周吴徐孙马朱胡郭何高林罗'.split('')
const given = ['伟', '芳', '娜', '敏', '静', '丽', '强', '磊', '洋', '艳', '勇', '军', '杰', '涛', '明', '超']
interface Light { id: number; name: string; dept: string; amount: number; created: string }
function genLight(n: number): Light[] {
  const out = new Array<Light>(n)
  let a = 12345
  for (let i = 0; i < n; i++) {
    a = (Math.imul(a, 1103515245) + 12345) >>> 0
    out[i] = {
      id: i + 1,
      name: surnames[a % 20] + given[(a >>> 8) % 16],
      dept: depts[(a >>> 12) % 8],
      amount: 1000 + ((a >>> 4) % 90000),
      created: `20${String(18 + ((a >>> 16) % 8))}-${String(1 + ((a >>> 20) % 12)).padStart(2, '0')}-${String(1 + ((a >>> 24) % 28)).padStart(2, '0')}`,
    }
  }
  return out
}
const hugeN = ref(1_000_000)
const huge = shallowRef<Light[]>([])
const hugeCols: ColumnDef[] = [
  { key: 'id', title: 'ID', width: 110, sortable: true, filterType: 'number' },
  { key: 'name', title: '姓名', width: 140, sortable: true },
  { key: 'dept', title: '部门', width: 120, sortable: true, filterOptions: depts.map((d) => ({ label: d, value: d })) },
  { key: 'amount', title: '金额', width: 140, align: 'right', sortable: true, filterType: 'number', formatter: (v) => `¥${Number(v).toLocaleString()}`, editable: { type: 'number' } },
  { key: 'created', title: '日期', width: 140, sortable: true, filterType: 'date' },
]
function loadHuge(n: number) {
  hugeN.value = n
  const t = performance.now()
  huge.value = genLight(n)
  note.value = `生成 ${n.toLocaleString()} 行耗时 ${(performance.now() - t).toFixed(0)} ms。内容高度 ${(n * 40).toLocaleString()} px，已超过浏览器元素高度上限，使用滚动条缩放映射；点击表头排序在 Worker 里完成，页面不卡。`
}

/* ---------- ② 服务端无限滚动：500 万行，只缓存最近的窗口 ---------- */
const INF_TOTAL = 5_000_000
const reqStats = ref({ requests: 0, aborted: 0 })
async function loadBlock(q: BlockQuery, signal: AbortSignal) {
  reqStats.value.requests++
  signal.addEventListener('abort', () => reqStats.value.aborted++)
  await new Promise((r) => setTimeout(r, 150)) // 模拟网络
  if (signal.aborted) throw new DOMException('aborted', 'AbortError')
  const desc = q.sorts[0]?.order === 'desc'
  const rows = Array.from({ length: Math.min(q.limit, INF_TOTAL - q.offset) }, (_, i) => {
    const id = desc ? INF_TOTAL - (q.offset + i) : q.offset + i + 1
    return { id, name: surnames[id % 20] + given[id % 16], dept: depts[id % 8], amount: 1000 + ((id * 7919) % 90000), created: `2024-${String(1 + (id % 12)).padStart(2, '0')}-01` }
  })
  return { rows, total: INF_TOTAL }
}
const infCols: ColumnDef[] = hugeCols.map((c) => ({ ...c, filterType: false, sortable: c.key === 'id' || undefined, editable: false }))

/* ---------- ③ 超宽表：300 列 × 5 万行 ---------- */
const wideCols = computed<ColumnDef[]>(() => [
  { key: 'id', title: 'ID', width: 90, fixed: 'left', sortable: true },
  ...Array.from({ length: 300 }, (_, i) => ({ key: `c${i}`, title: `指标 ${i + 1}`, width: 110, align: 'right' as const, sortable: i < 20 })),
  { key: 'tail', title: '合计', width: 110, fixed: 'right' as const },
])
const wide = shallowRef<Record<string, number>[]>([])
function genWide() {
  wide.value = Array.from({ length: 50_000 }, (_, i) => {
    const r: Record<string, number> = { id: i + 1, tail: i * 3 }
    for (let j = 0; j < 300; j++) r[`c${j}`] = ((i * 31 + j * 17) % 1000) / 10
    return r
  })
}

/* ---------- ④ 变高行 ---------- */
const lorem = ['订单已提交，等待仓库确认。', '客户要求周末送达，并在送货前一小时电话联系；如无人签收请放置驿站。', '备注：易碎品，包装需加厚，外箱贴醒目标识。该客户为 VIP，优先处理。', '无', '地址变更：由上海市浦东新区调整为杭州市西湖区，联系人保持不变，请财务同步更新发票抬头与税号。']
const auto = shallowRef(Array.from({ length: 30_000 }, (_, i) => ({ id: i + 1, title: `工单 ${i + 1}`, note: lorem[i % 5].repeat(1 + (i % 3)) })))
const autoCols: ColumnDef[] = [
  { key: 'id', title: 'ID', width: 80, sortable: true },
  { key: 'title', title: '标题', width: 140 },
  { key: 'note', title: '备注（自动换行，行高随内容）', width: 460, ellipsis: false },
]

watch(mode, (m) => {
  note.value = ''
  if (m === 'huge' && !huge.value.length) loadHuge(hugeN.value)
  if (m === 'wide' && !wide.value.length) genWide()
  if (m === 'infinite') reqStats.value = { requests: 0, aborted: 0 }
}, { immediate: true })
</script>

<template>
  <div class="panel">
    <div class="row">
      <button :class="{ primary: mode === 'huge' }" @click="mode = 'huge'">① 百万行 · 缩放滚动 + Worker</button>
      <button :class="{ primary: mode === 'infinite' }" @click="mode = 'infinite'">② 500 万行 · 服务端无限滚动</button>
      <button :class="{ primary: mode === 'wide' }" @click="mode = 'wide'">③ 300 列超宽表 · 列虚拟化</button>
      <button :class="{ primary: mode === 'autoh' }" @click="mode = 'autoh'">④ 变高行</button>
    </div>
    <div v-if="mode === 'huge'" class="row" style="margin-top: 8px">
      <span>数据量</span>
      <button v-for="n in [1_000_000, 2_000_000]" :key="n" :class="{ primary: n === hugeN }" @click="loadHuge(n)">{{ n.toLocaleString() }}</button>
      <span class="muted">试试：点“姓名”表头排序、筛选金额、拖动滚动条到最底部（最后一行可达）、双击金额编辑（排序列被编辑后行会被就地移动）。</span>
    </div>
    <div v-if="mode === 'infinite'" class="muted" style="margin-top: 8px">
      快速拖动滚动条：只请求<b>停下来</b>的位置，已滚过去的在途请求被取消；内存中最多保留 {{ 24 }} 个块（每块 200 行）。未加载的行显示骨架。点击 ID 表头切换升 / 降序会清空缓存并重新请求。
    </div>
    <div v-if="mode === 'wide'" class="muted" style="margin-top: 8px">300 个可滚动列 × 5 万行 = 1500 万个单元格，但每行只渲染视口附近的十几列。横向滚动时左侧 ID、右侧“合计”保持固定。</div>
    <div v-if="mode === 'autoh'" class="muted" style="margin-top: 8px">行高由 ResizeObserver 实测，先按估算渲染；视口上方的行变高 / 变矮时自动补偿 scrollTop，内容不跳动。</div>
    <div v-if="note" class="muted" style="margin-top: 6px">{{ note }}</div>
    <div class="muted stat" style="margin-top: 6px">
      渲染 <b>{{ stats.rendered ?? '-' }}</b> 行 / 共 <b>{{ (stats.total ?? 0).toLocaleString() }}</b> 行
      · 缩放系数 <b>{{ stats.scale ? stats.scale.toFixed(2) : '-' }}</b>
      · 渲染列数 <b>{{ stats.renderedCols ?? '-' }}</b>
      · 排序 <b>{{ stats.viaWorker ? 'Worker' : '主线程' }}</b>
      <template v-if="mode === 'infinite'"> · 缓存块 <b>{{ stats.cachedBlocks ?? 0 }}</b> · 请求 <b>{{ reqStats.requests }}</b> · 已取消 <b>{{ reqStats.aborted }}</b></template>
    </div>
  </div>

  <DataTable v-if="mode === 'huge'" ref="tableRef" :columns="hugeCols" :data="huge" row-key="id" :height="600" :pagination="false" selectable exportable export-filename="百万行" />
  <DataTable v-else-if="mode === 'infinite'" ref="tableRef" :columns="infCols" :data="emptyData" mode="server" infinite :load-block="loadBlock" :block-size="200" :max-blocks="24" row-key="id" :height="600" exportable export-filename="500万行" />
  <DataTable v-else-if="mode === 'wide'" ref="tableRef" :columns="wideCols" :data="wide" row-key="id" :height="600" :pagination="false" />
  <DataTable v-else ref="tableRef" :columns="autoCols" :data="auto" row-key="id" :height="600" :pagination="false" auto-row-height :estimated-row-height="44" />
</template>
