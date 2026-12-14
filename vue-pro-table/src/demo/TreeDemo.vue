<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { DataTable } from '@/components/DataTable'
import type { ColumnDef } from '@/components/DataTable'

interface Node { id: number; name: string; headcount: number; budget: number; manager: string; children?: Node[]; hasChildren?: boolean }

let seq = 0
const names = ['华东', '华北', '华南', '西南', '海外']
const leafNames = ['研发', '产品', '设计', '市场', '销售', '运营', '财务', '人事']
function buildBig(regions: number, depts: number, teams: number): Node[] {
  return Array.from({ length: regions }, (_, i) => ({
    id: ++seq, name: `${names[i % 5]}大区-${i + 1}`, headcount: 0, budget: 0, manager: `负责人${seq}`,
    children: Array.from({ length: depts }, (_, j) => ({
      id: ++seq, name: `${leafNames[j % 8]}中心-${j + 1}`, headcount: 0, budget: 0, manager: `负责人${seq}`,
      children: Array.from({ length: teams }, (_, k) => ({
        id: ++seq, name: `小组-${i + 1}-${j + 1}-${k + 1}`, headcount: 5 + ((i + j + k) % 20), budget: 10000 * (1 + ((j + k) % 7)), manager: `负责人${seq}`,
      })),
    })),
  }))
}
const mode = ref<'small' | 'big' | 'lazy'>('small')
const data = shallowRef<Node[]>(buildBig(3, 4, 5))
const tableRef = ref<InstanceType<typeof DataTable>>()
const total = ref(0)
function count(list: Node[]): number {
  return list.reduce((s, n) => s + 1 + (n.children ? count(n.children) : 0), 0)
}
function load(m: 'small' | 'big' | 'lazy') {
  mode.value = m
  seq = 0
  if (m === 'small') data.value = buildBig(3, 4, 5)
  else if (m === 'big') data.value = buildBig(20, 50, 100) // 约 10.2 万节点
  else data.value = Array.from({ length: 8 }, (_, i) => ({ id: ++seq, name: `远程分公司-${i + 1}`, headcount: 0, budget: 0, manager: '—', hasChildren: true }))
  total.value = count(data.value)
}
total.value = count(data.value)

// 懒加载：点击展开时才请求子节点
async function loadChildren(row: Node): Promise<Node[]> {
  await new Promise((r) => setTimeout(r, 500))
  const deep = row.id > 1000
  return Array.from({ length: 5 }, (_, i) => ({
    id: row.id * 10 + i + 1000, name: `${row.name} / 子节点 ${i + 1}`, headcount: 10 + i, budget: 5000 * (i + 1), manager: '—', hasChildren: !deep,
  }))
}

const columns: ColumnDef[] = [
  { key: 'name', title: '组织', width: 320, sortable: true },
  { key: 'headcount', title: '人数', width: 100, align: 'right', sortable: true, filterType: 'number' },
  { key: 'budget', title: '预算', width: 140, align: 'right', sortable: true, filterType: 'number', formatter: (v) => `¥${Number(v).toLocaleString()}` },
  { key: 'manager', title: '负责人', width: 140 },
  { key: 'id', title: 'ID', width: 100, align: 'right', sortable: true, filterType: 'number' },
]
</script>

<template>
  <div class="panel">
    <div class="row">
      <button :class="{ primary: mode === 'small' }" @click="load('small')">小型组织树</button>
      <button :class="{ primary: mode === 'big' }" @click="load('big')">10 万节点</button>
      <button :class="{ primary: mode === 'lazy' }" @click="load('lazy')">懒加载</button>
      <button @click="tableRef?.expandAllTree()">全部展开</button>
      <button @click="tableRef?.collapseAllTree()">全部收起</button>
      <span class="muted stat">节点总数 <b>{{ total.toLocaleString() }}</b></span>
      <span class="muted">筛选时自动展开命中路径；排序按"同级"进行；展开后 10 万节点依然是虚拟滚动。</span>
    </div>
  </div>
  <DataTable
    ref="tableRef"
    :key="mode"
    :columns="columns"
    :data="data"
    row-key="id"
    :height="560"
    tree
    :pagination="false"
    :load-children="mode === 'lazy' ? loadChildren : undefined"
    exportable
    export-filename="组织树"
  />
</template>
