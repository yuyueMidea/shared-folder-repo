# 性能测试方法

## 一、指标与目标（10 万行，桌面 Chrome，生产构建）

| 指标 | 含义 | 目标 |
| --- | --- | --- |
| 渲染行数 / DOM 节点数 | 虚拟化是否生效 | 行 ≤ 30；节点数与总行数无关 |
| 首次渲染耗时 | 赋值数据 → 两帧绘制完成 | < 300 ms（不含数据生成） |
| 滚动 FPS / P95 帧时间 | 滚动流畅度 | ≥ 55 FPS；P95 < 20 ms；长帧(>50ms) = 0 |
| 排序 / 筛选耗时 | 数据管线 | 单列 < 100 ms；中文排序 < 250 ms |
| 内存 | JS 堆 | 10 万行 ≈ 数据本身大小 + 常数 |

## 二、方法 1：内置浏览器基准（推荐）

```bash
npm run build && npm run preview     # 必须用生产构建
```
打开页面 → “性能测试”标签：

1. 选择 10,000 / 100,000 / 500,000；
2. 点“运行基准测试”：自动完成 生成数据 → 首次渲染 → 单列排序 → 多列排序 → 3 条件筛选 → 3 秒自动滚动 FPS 采样；
3. 点“运行 + 全量渲染对照”：额外用 1 万行关闭虚拟滚动再测一轮，对比 `渲染行数 / DOM 节点 / 首次渲染 / FPS`；
4. “复制 JSON”保存结果。

测量原理见 `src/demo/benchmark.ts`：滚动测试用 `requestAnimationFrame` 每帧推进 `scrollTop`，记录相邻帧间隔，
统计 FPS、P95、最大帧与长帧数；DOM 节点用 `querySelectorAll('*')`；内存用 `performance.memory`（仅 Chromium）。

## 三、方法 2：Chrome DevTools

1. 无痕窗口、关闭扩展，打开生产构建页面；
2. Performance 面板 → 勾选 Screenshots，点 Record，手动拖动滚动条 3~5 秒后停止；
3. 检查：
   - **Frames** 行是否全绿，是否有红色长帧；
   - **Main** 线程中 `Recalculate Style / Layout / Update Layer Tree` 的每帧耗时；
   - 同一次滚动里 `Function Call (scroll)` 应很短，Vue 的 `patch` 只在跨行时出现；
4. Memory 面板拍堆快照，确认 DOM 节点数（Detached 节点应为 0，验证没有泄漏）；
5. 打开 Rendering → **Frame Rendering Stats** 实时观察 FPS；
6. 对照：把示例里的“虚拟滚动”开关关掉（先把数据量降到 1 万），观察节点数与帧时间的差异。

## 四、方法 3：Node 数据管线基准（回归用）

```bash
npm run bench
```
测量 筛选 / 数字排序 / ASCII 字符串排序 / 中文排序 / 3 列排序 在 10 万与 50 万行上的耗时，取多次运行的最小值。
修改 `utils/data.ts` 后用它做前后对比。

## 五、自动化断言（CI）

`npm run test` 中的 `tests/table.dom.test.ts` 在 jsdom 里挂载 **10 万行**，断言：
- 初始渲染行数 < 30，单元格数 < 600；
- 滚动到 50%、100% 位置后，渲染的起始行号正确，DOM 行数仍 < 30；
- 全选 10 万行后选择数 = 100000，DOM 行数不变；
- 展开行后后续行 `translateY` 正确下移，总高度正确。

jsdom 没有布局引擎，因此无法测 FPS；FPS 请用方法 1/2 在真实浏览器测。

## 六、常见性能陷阱自查

- 数据用了 `ref([...])` 而不是 `shallowRef`（10 万个 Proxy）；
- 在 `render` / 单元格插槽里做重计算或创建大对象；
- 在开发模式（`npm run dev`）下测性能（Vue 会做大量校验）；
- 浏览器开着 React/Vue Devtools 等扩展；
- 给每个单元格绑定复杂的 `:style` / 深层 `computed`。

## 七、v3 新增的测试手段

- **`npm run build && npm run verify:worker`**：在真实线程（`worker_threads`）里运行**构建出的** `sort.worker`，走真实的结构化克隆与 transfer；
  对 50 万行比较 Worker 与主线程 `sortRows` 的结果（逐行一致），并用 2ms 的事件循环探针测量主线程在两种方式下被阻塞的最长时间。
- **“性能测试”页 → “Worker 对比”**：浏览器里对同一份数据分别用主线程 / Worker 排序，用 rAF 间隔统计页面最长卡顿与掉帧数。
- **“超大数据”页**：百万行缩放滚动（首尾可达）、500 万行服务端无限滚动（观察请求数 / 已取消数 / 缓存块数）、300 列超宽表（渲染列数）、变高行。
  页面顶部实时显示 `渲染行数 / 总行数 / 缩放系数 / 渲染列数 / 排序线程`（来自 `getStats()`）。
- 自动化：`tests/sortcore.test.ts`（300 组随机用例对照朴素参考实现）、`tests/worker.test.ts`（列式 / 行式等价、协议、降级）、
  `tests/perf.dom.test.ts`（Worker 集成、120 万行缩放、列虚拟化、变高行锚点补偿、无限滚动）、`tests/incremental.dom.test.ts`（用 spy 证明没有触发整表排序）。
