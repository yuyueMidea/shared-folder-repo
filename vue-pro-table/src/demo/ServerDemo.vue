<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { DataTable } from '@/components/DataTable'
import type { TableQuery } from '@/components/DataTable'
import { createColumns } from './columns'
import { generateEmployees, mockServer, type Employee } from './mock'

const columns = createColumns()
// 假装这是后端数据库
const db = generateEmployees(100000)

const rows = shallowRef<Employee[]>([])
const total = ref(0)
const loading = ref(false)
const lastQuery = ref<TableQuery | null>(null)
const tableRef = ref<InstanceType<typeof DataTable>>()
let seq = 0

async function onRequest(q: TableQuery) {
  const id = ++seq // 竞态保护：只采纳最后一次请求的结果
  loading.value = true
  lastQuery.value = q
  const res = await mockServer(db, q, columns, 350)
  if (id !== seq) return
  rows.value = res.rows
  total.value = res.total
  loading.value = false
}
</script>

<template>
  <div class="panel">
    <div class="row">
      <span class="muted">服务端模式：组件只负责收集 页码 / 排序 / 筛选，并通过 <code>request</code> 事件交给后端；表格状态（列宽、隐藏列、排序、筛选、每页条数）刷新后依然保留。</span>
      <button @click="tableRef?.reload()">重新请求</button>
      <button @click="tableRef?.resetState()">重置表格状态</button>
    </div>
    <pre>{{ JSON.stringify(lastQuery, null, 1) }}</pre>
  </div>

  <DataTable
    ref="tableRef"
    mode="server"
    :columns="columns"
    :data="rows"
    :total="total"
    :loading="loading"
    row-key="id"
    :height="560"
    selectable
    persist="demo-server"
    @request="onRequest"
  />
</template>
