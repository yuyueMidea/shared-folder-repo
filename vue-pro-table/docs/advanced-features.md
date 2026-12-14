# 高级特性实现说明

## 1. 多级表头（列分组）

`ColumnDef.children` 可任意嵌套。渲染分三步：

1. `normalizeColumns`：`fixed` 只在最外层生效并向下继承；
2. `pruneTree`：去掉被隐藏的叶子，叶子全隐藏的分组随之消失；
3. 每个最外层节点渲染成**纵向 flex 容器**（分组标题 + 子列一行），叶子表头的高度 = `(总深度 − 所在层级) × 行高`（相当于 rowspan）。

之所以不用 CSS Grid：Grid 子项的 `position: sticky` 会被限制在自己的网格区域内，固定列将失效。
纵向 flex 容器作为 `sticky` 元素时，包含块是整行表头，固定列 / 横向滚动都正常。分组节点由 `HeaderNode.vue` 递归渲染，通过 `provide/inject` 拿到排序、拖拽列宽等上下文。
表体只关心叶子列，因此与虚拟滚动无关。

## 2. 合计行

`summary` 行放在滚动容器末尾并 `position: sticky; bottom: 0`，横向滚动时固定列同样 sticky。聚合在 `processed`（筛选后的全部数据）上做一次线性扫描；
`summary-scope="page"` 只统计当前页；服务端模式用 `summary-data` 传入后端算好的合计。聚合时空值、非数字被忽略，结果做 1e-8 取整抹平浮点误差。

## 3. 树形表格

- 数据管线：`原始树 → buildTreeView(筛选 + 同级排序) → 根节点分页 → flattenTree(按展开集合先序展开)`。
- 不拷贝行对象：筛选 / 排序只为受影响的节点生成新的子数组（identity `Map`），无筛选无排序时零拷贝。
- 展开后得到一个**平铺数组 + 深度数组**，因此虚拟滚动、选择、编辑全部沿用，10 万节点依然只渲染约 25 行。
- 筛选命中节点会保留其祖先并自动展开；排序仅在同级内进行。
- 懒加载：`loadChildren(row)` 返回子节点，结果缓存于 `lazyChildren` Map；节点用 `hasChildren: true` 标记“可展开但未加载”。
- 展开状态用 `Set`：`defaultExpandAll` 时它表示“被收起的节点”，否则表示“被展开的节点”。

## 4. 行分组聚合

分组前先按分组列排序（分组列即使没有 `sortable` 也会被临时视为可排序），然后一遍扫描生成 `[分组头, 行…]` 的平铺数组。分组头是一个带 `__group` 标记的合成行，
聚合值基于**整组**计算（收起后依然显示）。同样是平铺数组，所以虚拟滚动不需要任何特殊处理。分组头里的标签放在 `group-label-column`（默认第一个非固定列）。

## 5. 单元格合并与虚拟滚动

`spanMethod({row,rowIndex,rows,column,columnIndex})` 返回 `{rowspan, colspan}`：

- `colspan > 1`：该格宽度 = 被合并列宽度之和；被覆盖的格 `colspan = 0` → 不渲染节点；
- `rowspan > 1`：合并格高度 = 跨越行的偏移差，`align-self: flex-start` 溢出本行，所在行 `z-index: 1` 盖住后续行；被覆盖的格 `rowspan = 0` → 渲染空占位保持列宽。

**难点**：合并格的“起点行”可能已经滚出可视区，而被覆盖的行仍在可视区。做法是在计算渲染区间时，从 `start` 向上最多回溯 `maxRowSpan` 行，找到最早一个“仍然覆盖可视区”的起点行，把区间延长到它（这几行只是多渲染，位置不变）。
因此 `maxRowSpan` 应设为最大合并跨度。

## 6. 行拖拽排序

不用 HTML5 DnD（与虚拟滚动、自动滚动配合很差），而用指针事件：

- `pointerdown` 手柄 → 在 `window` 监听 `pointermove/up/cancel/Esc`；
- 每帧（rAF）把指针 Y 换算为表体坐标 `y = clientY − rect.top + scrollTop − 表头高度`，用高度模型 `indexAt(y)` 二分得到目标行，上半 / 下半决定 before / after，落点指示线直接按 `offsetOf` 定位；
- 指针靠近上下边缘时按距离加速自动滚动；
- 表格**只发 `row-reorder` 事件**，不改数据；业务决定写数组还是调接口（配套纯函数 `reorderByKey`）。
- 排序 / 筛选 / 分组 / 树形下顺序不是“真实顺序”，手柄自动禁用。

## 7. 右键菜单

`contextMenu` 可为 `true`、内置 key 与自定义项混排的数组，或按上下文返回数组的函数。内置：`copyCell copyRow selectRow expandRow sortAsc sortDesc clearSort hideColumn exportCsv exportXlsx divider`。
不适用的内置项自动隐藏（如没有 `selectable` 就没有 `selectRow`），首尾 / 连续的分隔线自动清理。菜单支持键盘（↑↓ Enter Esc）、贴边翻转、点击外部 / 滚动 / 失焦自动关闭。未开启 `contextMenu` 时不拦截浏览器原生菜单。

## 8. 流式导出

```
行批次(AsyncIterable) ─▶ 格式化(CSV 行 / XLSX <row> XML) ─▶ TextEncoder ─▶ [CompressionStream deflate-raw] ─▶ Sink
                                  每批之后 yieldMain()（scheduler.yield / setTimeout）        ├ File System Access（直接落盘）
                                                                                              └ Blob（降级：收集后下载）
```

- 数据以批为单位，**内存占用与总行数无关**（单元测试：100 万行、单次写入 < 2 MB）；每批后让出主线程，页面不会冻结；`AbortSignal` 可随时取消。
- **XLSX**：自带最小 ZIP 写入器（`ZipWriter`）。小文件用 STORE；sheet 数据用 `CompressionStream('deflate-raw')` + data descriptor，**无需预先知道大小**。
  字符串使用 `inlineStr`（无共享字符串表，可流式），所以 `=SUM()` 之类内容在 xlsx 里只是文本，不存在公式注入；首行加粗冻结、自动筛选、列宽按列设置。
  不支持 `CompressionStream` 的环境退化为“缓冲后 STORE”。已用 openpyxl 读取 10 万行验证。
- **CSV**：UTF-8 BOM（Excel 不乱码）、RFC 4180 转义、对 `= + - @` 开头的文本加 `'` 前缀防注入（纯数字文本如 `-5` 不受影响）。
- 范围：全部（筛选 + 排序后，树形则先序遍历全部节点）/ 当前页 / 已选。服务端模式用 `export-loader(query, signal)` 按页拉取、边拉边写。
- 取值：`raw`（默认，数字保持数字）/ `display`（与界面一致，含 `formatter`）；列上 `exportValue`、`exportable:false` 可精细控制。
- `showSaveFilePicker` 需要用户手势，所以文件选择器是 `runExport` 里**第一个同步发起**的调用。
