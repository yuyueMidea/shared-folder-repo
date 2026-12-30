# ProTable — Vue 3 生产级数据表格

面向后台管理系统的通用表格组件，**10 万行数据下 DOM 行节点恒定在 ~25 个**。

```bash
npm install
npm run dev        # 示例：客户端 10 万行 / 服务端分页 / 性能测试
npm run test       # 124 个用例（含 10 万 / 120 万行挂载与滚动、100 万行流式导出、Worker 协议、增量重排、无限滚动）
npm run verify:worker   # 先 npm run build：在真实线程里运行构建出的 Worker，核对结果并测量主线程阻塞
npm run export:sample   # 生成 10 万行 xlsx / csv 样例，可用 Excel / openpyxl 交叉验证
npm run bench      # 10 万 / 50 万行 筛选与排序耗时（Node）
npm run build && npm run preview   # 生产构建（性能测试请在此模式下进行）
```

目录：`src/components/DataTable/` 是组件本体（拷贝整个目录即可使用）；`src/demo/` 为示例；
`docs/virtual-scroll.md` 讲虚拟滚动原理；`docs/performance-testing.md` 讲性能测试方法；
`docs/performance-optimizations.md` 讲 Worker / 增量重排 / 中文排序加速 / 超大数据 / 列虚拟化 / 变高行；
`docs/advanced-features.md` 讲多级表头 / 合计 / 树 / 分组 / 合并 / 拖拽 / 右键 / 导出；`docs/persistence.md` 讲持久化、视图、URL 同步、跨标签页与版本迁移。

## 功能清单

| 功能 | 用法 |
| --- | --- |
| 动态列配置 | `columns` 是普通响应式数组，增删改列即时生效；用户可在“列设置”里显隐/拖拽排序 |
| 排序 | 列上 `sortable: true`；点击循环 升序→降序→取消，**Shift+点击多列排序**；可传自定义比较器 |
| 多条件筛选 | 工具栏“筛选”：字段 × 运算符 × 值，支持 且/或，文本/数字/下拉/日期/布尔 5 类 |
| 分页 | `pagination`（默认开）、`v-model:page`、`v-model:pageSize` |
| 多选 / 批量操作 | `selectable`、`batch-actions`、`#batch-actions` 插槽、`row-selectable`；选择集跨页保留；支持“选择全部 N 条” |
| 列宽拖拽 | 拖动表头右缘；双击恢复默认；`minWidth / maxWidth / resizable` |
| 列显示隐藏 | 工具栏“列设置”，`hidden`、`hideable: false` |
| 固定表头 / 固定列 | 表头 `position: sticky`；列 `fixed: 'left' \| 'right'`，带滚动阴影 |
| 单元格自定义渲染 | `column.render(ctx)`（返回 VNode）、`column.formatter`、`#cell-{key}` 插槽、`#header-{key}` 插槽 |
| 行展开 | `expandable` + `#expand` 插槽；展开高度由 ResizeObserver 实测，与虚拟滚动兼容 |
| 行内编辑 | `column.editable`；`edit-mode="cell"`（双击）或 `"row"`（操作列 保存/取消）；必填/范围/自定义校验；`before-save` 异步钩子 |
| 虚拟滚动 | 默认开启，`virtual`、`overscan`、`row-height` |
| 服务端分页/排序/筛选 | `mode="server"` + `@request` + `total` + `loading` |
| 状态持久化 | `persist="唯一key"`：列宽、显隐、顺序、排序、筛选、每页条数、分组；同步 / 异步（服务端）存储适配器；见下方 v2 |
| **多级表头** | `columns` 里用 `children` 嵌套任意层；`fixed` 写在最外层；分组整体显隐 / 拖拽排序 |
| **合计行** | `summary` + 列上 `summary: 'sum'\|'avg'\|'min'\|'max'\|'count'\|fn`；sticky 在底部；服务端用 `summary-data` |
| **树形表格** | `tree`、`children-key`、`default-expand-all`、`load-children`（懒加载）；筛选自动展开命中路径；同级排序；仍然虚拟滚动 |
| **行分组聚合** | `v-model:group-by` 或工具栏“分组”（列上 `groupable`）；分组头显示数量与聚合，可收起 |
| **单元格合并** | `span-method` 返回 `{rowspan, colspan}`；纵向合并在虚拟滚动下通过“向上回溯”保证起点行滚出视口后合并格仍然存在 |
| **行拖拽排序** | `row-draggable` + `@row-reorder`；指针事件实现，支持边缘自动滚动；排序 / 筛选 / 分组 / 树形下自动禁用；配套 `reorderByKey()` |
| **右键菜单** | `context-menu`：`true` / 内置 key 与自定义项混排 / 函数；单元格与表头各有默认菜单 |
| **流式导出** | `exportable`、`exportData()`：CSV / Excel(.xlsx)，范围 全部 / 当前页 / 已选；分批让出主线程、可取消、有进度；支持 File System Access API 直接落盘；服务端用 `export-loader` 分页拉取 |
| **命名视图** | `view-store`：保存 / 应用 / 更新 / 重命名 / 删除 / 设默认；本地与 HTTP 两种实现 |
| **URL 同步** | `url-sync`：页码、每页条数、排序、筛选、分组写入地址栏，可分享链接，支持前进 / 后退 |
| **跨标签页同步** | `persist-sync`：BroadcastChannel，一个标签页的调整实时同步到其他标签页 |
| **Web Worker 排序 / 筛选** | 默认 ≥ 10 万行启用（`worker-threshold`）；列式数据 + transfer；50 万行三列排序页面卡顿 171 ms → 4 ms；出错 / 不可用自动降级 |
| **中文排序加速** | 去重排名 + 基数排序：50 万行中文排序 741 ms → 42 ms |
| **增量重排** | 编辑排序列后就地移动该行，不整表重排（`refresh(keys, [row])`，组件内编辑自动使用） |
| **超大数据量** | 客户端：滚动条缩放映射（超过 `max-content-height` 自动启用，百万行首尾可达）；服务端：`infinite` + `load-block` 无限滚动与 LRU 窗口缓存 |
| **列虚拟化** | 可滚动列 ≥ 40 自动开启（`column-virtual`）；固定列不受影响 |
| **变高行** | `auto-row-height`：ResizeObserver 实测 + Fenwick 树 + 滚动锚点补偿 |
| **版本迁移** | `persist-version` + `persist-migrations` + `column-aliases`；列新增 / 删除 / 改名自动对齐，新增列按相对位置插入 |

## 快速上手

```vue
<script setup lang="ts">
import { shallowRef } from 'vue'
import { DataTable, type ColumnDef } from '@/components/DataTable'

const rows = shallowRef(await fetchAll())          // ★ 大数组用 shallowRef
const columns: ColumnDef[] = [
  { key: 'id', title: 'ID', width: 90, fixed: 'left', sortable: true, filterType: 'number' },
  { key: 'name', title: '姓名', width: 120, sortable: true, editable: { required: true } },
  { key: 'status', title: '状态', width: 110, filterOptions: [{ label: '在职', value: 'active' }],
    render: ({ value }) => h('b', String(value)) },
  { key: 'salary', title: '月薪', align: 'right', formatter: (v) => `¥${v}`, sortable: true, filterType: 'number' },
]
</script>

<template>
  <DataTable
    :columns="columns" :data="rows" row-key="id" :height="600"
    :pagination="false" selectable expandable persist="user-table"
    :batch-actions="[{ key: 'delete', label: '批量删除', danger: true, confirm: '确定删除？' }]"
    @batch-action="({ action, keys }) => remove(keys)"
  >
    <template #cell-name="{ row, value }"><a :href="`/u/${row.id}`">{{ value }}</a></template>
    <template #expand="{ row }">详情：{{ row.email }}</template>
  </DataTable>
</template>
```

### 服务端模式

```vue
<DataTable mode="server" :columns="columns" :data="rows" :total="total" :loading="loading"
           row-key="id" persist="orders" @request="load" />
```
```ts
async function load(q: TableQuery) {            // { page, pageSize, sorts, filter:{logic,conditions} }
  const id = ++seq; loading.value = true
  const res = await api.list(q)
  if (id !== seq) return                         // 丢弃过期响应
  rows.value = res.items; total.value = res.total; loading.value = false
}
```
首次 `request` 在持久化状态恢复之后发出，因此刷新页面后会带着用户上次的排序/筛选/每页条数请求。

## API

**v2 新增 Props**：`tree`、`childrenKey`、`hasChildrenKey`、`treeColumn`、`indent`、`defaultExpandAll`、`loadChildren`、`summary`、`summaryLabel`、
`summaryScope`、`summaryData`、`groupLabelColumn`、`spanMethod`、`maxRowSpan`、`rowDraggable`、`contextMenu`、`exportable`、`exportFilename`、
`exportSheetName`、`exportPageSize`、`exportLoader`、`persistAdapter`、`persistVersion`、`persistMigrations`、`columnAliases`、`persistSync`、`urlSync`、`viewStore`；
`v-model:groupBy`。**新增事件**：`tree-expand`、`row-reorder`、`context-menu-action`、`export-done`、`export-error`、`persist-error`、`state-migrated`、`state-sync`、`view-change`。
**新增方法**：`exportData()`、`cancelExport()`、`expandAllTree()`、`collapseAllTree()`、`setGroupBy()`、`applyView()`。
**服务端 `TableQuery` 新增** `groupBy` 字段。
**v3 新增 Props**：`sortWorker`、`workerThreshold`、`maxContentHeight`、`columnVirtual`、`columnOverscan`、`autoRowHeight`、`estimatedRowHeight`、`infinite`、`loadBlock`、`blockSize`、`maxBlocks`；
**事件**：`worker-error`、`load-error`；**方法**：`refresh(changedKeys?, changedRows?)`、`retryInfinite()`；`getStats()` 增加 `scale / viaWorker / computing / cachedBlocks / renderedCols`。

**Props**：`columns`、`data`、`rowKey='id'`、`height=560`、`rowHeight=40`、`headerHeight=40`、`overscan=6`、`virtual=true`、
`mode='client'|'server'`、`loading`、`total`、`pagination=true`、`pageSizes`、`selectable`、`rowSelectable`、`batchActions`、
`expandable`、`rowExpandable`、`expandedRowHeight=120`、`editMode='cell'|'row'`、`beforeSave`、`multiSort=true`、`stripe`、`border`、
`rowClass`、`persist`、`persistInclude`、`persistStorage`、`autoRequest=true`、`showToolbar=true`、`emptyText`。

**Events**：`request`、`sort-change`、`filter-change`、`page-change`、`selection-change`、`batch-action`、`expand-change`、
`column-resize`、`edit-saved`、`row-click`。

**Slots**：`toolbar-left`、`toolbar-right`、`batch-actions`、`cell-{key}`、`header-{key}`、`expand`、`row-actions`、`empty`、`footer`。

**暴露方法**（`ref`）：`reload()`、`getQuery()`、`refresh(changedKeys?)`、`getSelectedKeys()`、`getSelectedRows()`、`clearSelection()`、
`scrollToIndex(i)`、`scrollToTop()`、`startRowEdit(row)`、`cancelEdit()`、`toggleExpand(key)`、`setSorts()`、`setFilter()`、`resetState()`、`getStats()`。

主题：覆盖 `--dt-*` CSS 变量，或在祖先加 `data-theme="dark"`。

## 使用注意（生产环境）

1. **大数据数组用 `shallowRef` / `markRaw`**。深响应式会给 10 万个对象建 Proxy，内存与初始化耗时都会翻倍。
   原地修改行数据后请调用 `refresh(['列key'], [行对象])`，传入行对象可走增量重排，否则整表重算。
2. **原地修改行数据后调用 `tableRef.refresh(['被改的列key'])`**（浅层引用不会自动触发）。通过组件内编辑产生的修改已自动处理。
3. `height` 必须是确定高度（数字或 `calc()/vh`），虚拟滚动依赖容器高度。
4. `rowKey` 必须唯一且稳定（选择、展开、编辑均依赖它）。
5. 客户端模式：排序 / 筛选在 Worker 里完成，百万行量级可用（受内存限制，行对象越大越吃内存）；需要更大规模或数据本就在服务端时，使用 `mode="server"` + `infinite`。
6. 内容高度超过 `max-content-height`（默认 1000 万 px）时自动启用滚动条缩放映射，避开浏览器元素高度上限；此时一格滚轮会跳过更多行，行拖拽禁用。
7. 批量删除用的是 `window.confirm`；需要自定义弹窗时去掉 `confirm` 字段，在 `batch-action` 事件里自行处理。
8. 行始终虚拟化；列在可滚动列 ≥ 40 时自动虚拟化（与 `span-method` 互斥）。
9. 多级表头：`fixed` 只在最外层生效（子列上的会被忽略）；列设置里分组整体拖拽，组内顺序以定义为准。
10. 分组与分页同时开启时，分组发生在“当前页”内；想看全量分组请关闭分页（虚拟滚动足够）。服务端分组需要后端按 `groupBy` 先排序。
11. 单元格合并的 `colspan` 不要跨越固定列与普通列的边界；纵向合并请把 `max-row-span` 设为最大合并行数。
12. 导出：Excel 单表上限 1,048,575 行（超出会截断并在 `export-done` 里标记 `truncated`）；`showSaveFilePicker` 必须在点击事件的同步调用链里触发，所以请直接用内置“导出”按钮 / `exportData()` 绑定点击，不要先 `await` 别的东西。
13. CSV 默认对 `= + - @` 开头的文本加 `'` 前缀以防 CSV 注入；不需要时可自行用 `exportTo()` 传 `escapeFormulas: false`。
