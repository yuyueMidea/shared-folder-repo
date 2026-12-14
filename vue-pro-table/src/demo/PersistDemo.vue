<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { DataTable } from '@/components/DataTable'
import type { ColumnDef, MigrationReport } from '@/components/DataTable'
import { createColumns } from './columns'
import { createFakeServerAdapter, createFakeServerViewStore } from './fakeServer'
import { generateEmployees, type Employee } from './mock'

const pageUrl = window.location.href
const rows = shallowRef<Employee[]>(generateEmployees(5000, 3))
const schema = ref<1 | 2>(1)
const mountKey = ref(0)
const log = ref<string[]>([])
const say = (s: string) => log.value.unshift(`${new Date().toLocaleTimeString()}  ${s}`)

const adapter = createFakeServerAdapter(700) // 模拟：每次读 700ms、写 350ms 的服务端存储
const viewStore = createFakeServerViewStore('demo-persist', 300)

// 版本 1：没有 city 列，职级叫 "grade"；版本 2：新增 city，grade 改名为 level
const columns = computed<ColumnDef[]>(() => {
  const all = createColumns()
  if (schema.value === 2) return all
  return all.filter((c) => c.key !== 'city').map((c) => (c.key === 'level' ? { ...c, key: 'grade', title: '职级(旧)' } : c))
})
const migrations = {
  1: (s: any) => ({ ...s, pageSize: s.pageSize ?? 50 }), // v1 → v2 的结构迁移示例
}
function switchSchema(v: 1 | 2) {
  schema.value = v
  mountKey.value++ // 重新挂载，模拟"发布了新版本后用户再次打开页面"
  say(`切换到列定义 v${v}，重新挂载`)
}
function onMigrated(r: MigrationReport) {
  say(`状态迁移：v${r.fromVersion}→v${r.toVersion}｜新增列 [${r.addedColumns}]｜移除列 [${r.removedColumns}]｜丢弃排序 ${r.droppedSorts}｜丢弃筛选 ${r.droppedFilters}`)
}
</script>

<template>
  <div class="panel">
    <h3>状态持久化增强</h3>
    <ul class="muted" style="margin: 0 0 8px; padding-left: 18px">
      <li><b>服务端存储</b>：适配器是异步的（本页用 700ms 延迟模拟）；首屏显示加载态，恢复完成后才发出第一次请求。</li>
      <li><b>命名视图</b>：工具栏“视图”可保存 / 更新 / 重命名 / 设为默认；本页视图也存在“服务端”。</li>
      <li><b>URL 同步</b>：排序 / 筛选 / 分页 / 分组写入地址栏，复制链接即可分享当前视图；URL 优先级最高。</li>
      <li><b>跨标签页</b>：<a :href="pageUrl" target="_blank" rel="noopener">新开一个标签页</a>，调整列宽 / 排序，另一页实时同步。</li>
      <li><b>版本迁移</b>：先在 v1 下调整列宽、排序（含“职级”）→ 切到 v2（新增 city 列、grade 改名 level）→ 看设置如何被保留 / 迁移。</li>
    </ul>
    <div class="row">
      <span>列定义版本</span>
      <button :class="{ primary: schema === 1 }" @click="switchSchema(1)">v1</button>
      <button :class="{ primary: schema === 2 }" @click="switchSchema(2)">v2（新增 city，grade→level）</button>
      <button @click="mountKey++; say('重新挂载（模拟刷新页面）')">模拟刷新</button>
    </div>
    <pre>{{ log.join('\n') || '（迁移 / 同步 / 错误事件会显示在这里）' }}</pre>
  </div>
  <DataTable
    :key="mountKey"
    :columns="columns"
    :data="rows"
    row-key="id"
    :height="520"
    :page-sizes="[20, 50, 100]"
    selectable
    persist="demo-persist"
    :persist-adapter="adapter"
    :persist-version="schema"
    :persist-migrations="migrations"
    :column-aliases="{ grade: 'level' }"
    persist-sync
    url-sync
    :view-store="viewStore"
    @state-migrated="onMigrated"
    @state-sync="say('收到其他标签页的状态同步')"
    @persist-error="(e) => say(`持久化错误：${e instanceof Error ? e.message : e}`)"
    @view-change="(v) => say(`应用视图：${v?.name ?? '默认'}`)"
  />
</template>
