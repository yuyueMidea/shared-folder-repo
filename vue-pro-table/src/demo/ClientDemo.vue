<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { DataTable, createLocalViewStore, reorderByKey } from '@/components/DataTable'
import type { BatchPayload, EditPayload, RowReorderPayload, SelectionPayload } from '@/components/DataTable'
import { createColumns } from './columns'
import { generateEmployees, type Employee } from './mock'

const columns = createColumns()
const sizes = [1000, 10000, 100000, 500000]
const count = ref(100000)
// 大数组一律 shallowRef：避免 Vue 对 10 万个对象做深度代理
const rows = shallowRef<Employee[]>(generateEmployees(count.value))
const tableRef = ref<InstanceType<typeof DataTable>>()
const pagination = ref(false)
const virtual = ref(true)
const log = ref('双击单元格编辑；点击表头排序（Shift 多列）；拖动表头右缘调整列宽；右键单元格 / 表头打开菜单；拖动最左侧 ⠿ 调整行顺序（未排序、未筛选时）。')
const selected = ref(0)
const viewStore = createLocalViewStore('demo-client') // 命名视图：存在 localStorage

function regenerate(n: number) {
  count.value = n
  const t = performance.now()
  rows.value = generateEmployees(n)
  log.value = `生成 ${n.toLocaleString()} 行耗时 ${(performance.now() - t).toFixed(0)} ms`
}

const batchActions = [
  { key: 'vip', label: '设为 VIP' },
  { key: 'export', label: '导出选中' },
  { key: 'delete', label: '批量删除', danger: true, confirm: '确定删除选中的数据吗？此操作不可撤销。' },
]

function onSelection(p: SelectionPayload) {
  selected.value = p.count
}
function onBatch({ action, keys, rows: picked }: BatchPayload<Employee>) {
  if (action.key === 'delete') {
    const set = new Set(keys)
    rows.value = rows.value.filter((r) => !set.has(r.id))
    tableRef.value?.clearSelection()
    log.value = `已删除 ${keys.length.toLocaleString()} 行`
  } else if (action.key === 'vip') {
    picked.forEach((r) => (r.vip = true))
    tableRef.value?.refresh(['vip']) // 原地修改后通知表格重绘
    log.value = `已将 ${picked.length.toLocaleString()} 人设为 VIP`
  } else {
    tableRef.value?.exportData({ format: 'xlsx', scope: 'selected' })
  }
}

// 行拖拽：表格只发事件，数据怎么落（本地数组 / 调接口）由业务决定
function onReorder(p: RowReorderPayload<Employee>) {
  rows.value = reorderByKey(rows.value, (r) => r.id, p.key, p.targetKey, p.position) as Employee[]
  log.value = `#${p.key} 移到了 #${p.targetKey} ${p.position === 'after' ? '之后' : '之前'}（新位置 ${p.toIndex + 1}）`
}

async function beforeSave(p: EditPayload) {
  await new Promise((r) => setTimeout(r, 150))
  if ('name' in p.changes && String(p.changes.name.newValue).includes('x')) throw new Error('姓名不能包含 x（演示服务端校验失败）')
}
const contextMenu = [
  'copyCell', 'copyRow', 'divider', 'selectRow', 'expandRow', 'divider',
  { key: 'alert', label: '自定义：显示该行 ID', onClick: (ctx: any) => (log.value = `右键行 ID = ${ctx.row?.id}`) },
  'divider', 'exportXlsx', 'exportCsv',
]
</script>

<template>
  <div class="panel">
    <div class="row">
      <span>数据量</span>
      <button v-for="n in sizes" :key="n" :class="{ primary: n === count }" @click="regenerate(n)">{{ n.toLocaleString() }}</button>
      <label><input v-model="pagination" type="checkbox" /> 分页（关闭则 10 万行一次性虚拟滚动）</label>
      <label><input v-model="virtual" type="checkbox" /> 虚拟滚动</label>
      <span class="muted stat">已选 <b>{{ selected.toLocaleString() }}</b> 行</span>
    </div>
    <div class="muted" style="margin-top: 6px">{{ log }}</div>
  </div>

  <DataTable
    ref="tableRef"
    :columns="columns"
    :data="rows"
    row-key="id"
    :height="620"
    :virtual="virtual"
    :pagination="pagination"
    :page-sizes="[50, 100, 200, 500]"
    selectable
    expandable
    row-draggable
    exportable
    export-filename="员工表"
    :context-menu="contextMenu"
    :batch-actions="batchActions"
    :before-save="beforeSave"
    :view-store="viewStore"
    persist="demo-client"
    persist-sync
    @selection-change="onSelection"
    @batch-action="onBatch"
    @row-reorder="onReorder"
    @edit-saved="(p) => (log = `已保存 #${p.rowKey}：${Object.keys(p.changes).join('、')}`)"
    @export-done="(p) => (log = `导出完成：${p.rows.toLocaleString()} 行，${(p.bytes / 1048576).toFixed(2)} MB → ${p.filename}${p.truncated ? '（超出 Excel 行数上限，已截断）' : ''}`)"
    @export-error="(e) => (log = `导出失败：${e instanceof Error ? e.message : e}`)"
  >
    <template #toolbar-left>
      <strong>员工表</strong>
      <span class="muted stat">共 {{ rows.length.toLocaleString() }} 行</span>
    </template>

    <template #cell-progress="{ value }">
      <div class="bar" :title="`${value}%`"><i :style="{ width: `${value}%` }" /></div>
    </template>

    <template #expand="{ row }">
      <dl class="detail">
        <div><dt>邮箱</dt><dd>{{ row.email }}</dd></div>
        <div><dt>部门 / 城市</dt><dd>{{ row.department }} · {{ row.city }}</dd></div>
        <div><dt>月薪</dt><dd>¥{{ row.salary.toLocaleString() }}</dd></div>
        <div><dt>入职日期</dt><dd>{{ row.createdAt }}</dd></div>
      </dl>
    </template>
  </DataTable>
</template>
