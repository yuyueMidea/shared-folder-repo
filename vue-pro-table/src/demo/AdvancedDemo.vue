<script setup lang="ts">
import { computed, h, ref, shallowRef } from 'vue'
import { DataTable } from '@/components/DataTable'
import type { ColumnDef, SpanContext } from '@/components/DataTable'
import { departmentOptions, generateEmployees, statusOptions, type Employee } from './mock'

const rows = shallowRef<Employee[]>(generateEmployees(20000, 7))
const merge = ref(false)
const summaryScope = ref<'all' | 'page'>('all')
const money = (v: unknown) => `¥${Number(v).toLocaleString()}`
const statusText = Object.fromEntries(statusOptions.map((o) => [o.value, o.label]))

// 多级表头：children 嵌套任意层；fixed 只写在最外层
const columns = computed<ColumnDef[]>(() => [
  { key: 'id', title: 'ID', width: 80, fixed: 'left', sortable: true, filterType: 'number', hideable: false, summary: 'count' },
  {
    key: 'g-base', title: '基本信息', children: [
      { key: 'name', title: '姓名', width: 100, sortable: true },
      { key: 'age', title: '年龄', width: 80, align: 'right', sortable: true, filterType: 'number', summary: 'avg' },
      { key: 'city', title: '城市', width: 90, sortable: true, groupable: true },
    ],
  },
  {
    key: 'g-job', title: '职务', children: [
      { key: 'department', title: '部门', width: 100, sortable: true, filterOptions: departmentOptions, groupable: true },
      { key: 'level', dataIndex: 'profile.level', title: '职级', width: 80, sortable: true, groupable: true },
      { key: 'status', title: '状态', width: 100, filterOptions: statusOptions, groupable: true,
        render: ({ value }) => h('span', { class: ['tag', `tag--${value}`] }, statusText[String(value)]) },
    ],
  },
  {
    key: 'g-pay', title: '薪酬绩效', children: [
      { key: 'pay-a', title: '收入', children: [
        { key: 'salary', title: '月薪', width: 120, align: 'right', sortable: true, filterType: 'number', formatter: money, summary: 'sum', summaryFormatter: money },
      ] },
      { key: 'score', title: '绩效分', width: 100, align: 'right', sortable: true, filterType: 'number', summary: 'avg' },
    ],
  },
  { key: 'createdAt', title: '入职日期', width: 130, sortable: true, filterType: 'date', fixed: 'right' },
])

// 纵向合并相同部门：按"当前展示的行"判断，因此排序 / 筛选后仍然正确（需要先按部门排序）
function spanMethod({ row, rowIndex, rows: shown, column }: SpanContext<Employee>) {
  if (!merge.value || column.key !== 'department') return
  if (rowIndex > 0 && shown[rowIndex - 1].department === row.department) return { rowspan: 0, colspan: 1 }
  let n = 1
  while (rowIndex + n < shown.length && shown[rowIndex + n].department === row.department) n++
  return { rowspan: n, colspan: 1 }
}
const tableRef = ref<InstanceType<typeof DataTable>>()
function toggleMerge() {
  merge.value = !merge.value
  tableRef.value?.setSorts(merge.value ? [{ key: 'department', order: 'asc' }] : [])
  tableRef.value?.refresh()
}
</script>

<template>
  <div class="panel">
    <div class="row">
      <span class="muted">多级表头（含 3 层）· 合计行（sticky 底部）· 行分组聚合（工具栏“分组”）· 单元格合并（含虚拟滚动下的回溯渲染）</span>
      <button :class="{ primary: merge }" @click="toggleMerge">{{ merge ? '取消合并部门列' : '合并相同部门' }}</button>
      <label>合计范围
        <select v-model="summaryScope"><option value="all">筛选后全部</option><option value="page">当前页</option></select>
      </label>
    </div>
  </div>
  <DataTable
    ref="tableRef"
    :columns="columns"
    :data="rows"
    row-key="id"
    :height="600"
    :pagination="merge ? false : true"
    :page-sizes="[50, 100, 500]"
    summary
    :summary-scope="summaryScope"
    :span-method="spanMethod"
    :max-row-span="3000"
    group-label-column="name"
    persist="demo-advanced"
  />
</template>
