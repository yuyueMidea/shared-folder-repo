# 状态持久化增强

## 数据模型

```ts
interface TableState {
  format: 2
  schemaVersion: number          // 业务维护的结构版本（persist-version）
  columns: string[]; leaves: string[]   // 保存时的列集合，用来检测"列变了"
  widths? visibility? order? sorts? filter? pageSize? groupBy?
  activeViewId?: string | null
  updatedAt: number
}
```
读取时校验并丢弃脏字段；兼容第一版的 `{version:1}` 数据。

## 初始化优先级

```
已保存状态（可异步） → 默认视图（仅当没有已保存状态且 URL 无参数） → URL 参数（最高）
```
同步存储在 `setup` 内完成，首帧就是恢复后的状态（无闪烁）；异步存储期间显示加载态，**服务端模式的首个 `request` 等恢复完成后才发出**。

## 1. 存储适配器（含服务端存储）

```ts
interface PersistAdapter {
  load(key): Promise<string | null> | string | null
  save(key, value): Promise<void> | void
  remove(key): Promise<void> | void
}
```
内置：`defaultAdapter()`（localStorage）、`fromStorage(storage)`、`createHttpAdapter({ url: k => `/api/table-state/${k}`, headers })`（GET / PUT / DELETE，404 视为无数据）。
写入做 300ms 防抖，页面卸载时 flush；失败触发 `persist-error`，不影响表格使用。

## 2. 命名视图

```ts
const viewStore = createHttpViewStore({ baseUrl: '/api/table-views/orders' })  // 或 createLocalViewStore('orders')
```
`<DataTable :view-store="viewStore" />` 后工具栏出现“视图”：保存当前配置为新视图、应用、更新（配置与视图不一致时出现“●”）、重命名、设为默认（唯一）、删除。
视图保存完整状态（含不在 `persist-include` 里的字段）。应用视图前同样会 `reconcile`，所以老视图遇到新列定义也不会出错。自定义后端只需实现 `list / save / remove` 三个方法。

## 3. URL 同步

`url-sync`（或 `{ prefix: 'u_', mode: 'push' }`）把 页码 / 每页条数 / 排序 / 筛选 / 分组 写入地址栏，只写入非默认值：

```
?dt_page=3&dt_size=100&dt_sort=salary:desc,name:asc&dt_group=department&dt_filter={"l":"and","c":[["age","gt",30]]}
```
`replace` 模式（默认）不污染历史；`push` 模式支持前进 / 后退（`popstate` 时整体回放）。手写错误的参数会被忽略。

## 4. 跨标签页同步

`persist-sync` 使用 `BroadcastChannel`：本标签页写入存储后广播，其他标签页收到后 reconcile + 应用，并触发 `state-sync`；服务端模式下若查询条件变了会重新请求。
应用外部状态时有 `suppress` 保护，不会回写造成死循环。

## 5. 列集合变化与版本迁移

`reconcileState(saved, { version, topKeys, leafKeys, migrations, aliases })` 依次做：

1. **版本**：保存的 `schemaVersion` 大于当前（用户回滚了部署）→ 丢弃；小于当前 → 依次执行 `migrations[from]`（返回 `null` 表示丢弃）；
2. **改名**：`column-aliases="{ oldKey: 'newKey' }"` 重写 widths / visibility / order / sorts / filter / groupBy 里的引用；
3. **列增删**：清理已不存在的列的设置；**新增列按它在定义里的相对位置插入 `order`**（紧跟前一列，而不是堆在最后）；
4. **失效引用**：引用了已删除列的排序 / 筛选 / 分组被剔除并计数；
5. 通过 `@state-migrated` 拿到报告 `{ fromVersion, toVersion, addedColumns, removedColumns, droppedSorts, droppedFilters, migrated }`，可用于提示用户。

```ts
<DataTable :persist-version="3"
  :persist-migrations="{
    1: s => ({ ...s, pageSize: 100 }),               // v1 → v2
    2: s => ({ ...s, widths: { ...s.widths, name: 160 } }),  // v2 → v3
  }"
  :column-aliases="{ grade: 'level' }" />
```
约定：**列定义发生“不兼容”变化时递增 `persist-version` 并提供迁移；单纯增删列无需迁移，自动对齐。**
