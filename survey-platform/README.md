# 问卷平台 · 里程碑 3：编辑器（文档模型 · 撤销重做 · 条件构造器）

技术栈：Vue 3 + 纯 JavaScript（ESM，无 TypeScript）+ Supabase · npm workspaces · Node ≥ 20。
（唯一的例外：`supabase/functions/api/index.ts` 是 Deno 入口，十来行的薄外壳。）

**核心思路不变**：一份编译产物（`compiled`，纯 JSON）驱动所有端。浏览器里的填写端、服务器上的提交裁决，用的是**同一份引擎代码**。

## 快速开始

```bash
npm install
npm test               # 198 项测试（schema 16 · engine 62 · backend 17 · renderer 10 · stats 9 · editor-core 84）
npm run demo           # 里程碑 1 的命令行演示
npm run dev:demo       # 浏览器演示（Vite）：发布 → 取卷 → 填写 → 裁决落库 → 统计，全在内存里跑
npm run build:demo     # 构建演示（JS 约 122 KB，gzip 约 45 KB）
npm run e2e            # 填写端浏览器端到端检查（需全局可用的 playwright + 先 build:demo）
npm run dev:editor     # 编辑器演示（Vite）：编辑示例问卷、预览、发布到内存库
npm run build:editor   # 构建编辑器演示（JS 约 177 KB，gzip 约 62 KB）
npm run e2e:editor     # 编辑器浏览器端到端检查（先 build:editor）
npm run sync:edge      # 把包源码同步进 supabase/functions/_shared/vendor（部署前必须执行）
npm run verify:edge    # 用 vendor 副本跑一遍发布→取卷→提交，确认部署的那份代码可运行
```

## 目录

```
packages/
  schema/        协议：常量、题型注册表、结构校验、迁移器、示例问卷
  logic-engine/  语义：表达式、依赖图/环检测、静态分析、运行时视图、导航、提交裁决（含一致性测试集）
  backend/       业务：publishSurvey / getPublicSurvey / submitResponse + HTTP 适配 + 内存/Supabase 两种 db
  stats/         统计：分母=被展示人数，尊重三态与有效性标记
  editor-core/   编辑器内核（无界面）：规范化模型、原子操作、命令、撤销重做、引用索引、诊断、条件构造器
  editor/        编辑器界面（Vue 3）：大纲/画布/属性/问题/预览 + 条件构造器组件 + 演示应用
  renderer/      填写端：createSession（框架无关）+ SurveyForm 与 8 个题型 Vue 组件 + 演示应用
supabase/
  migrations/    0001 初始表 + RLS；0002 答卷不可变、索引、updated_at
  functions/api  Edge Function 外壳；_shared/vendor 由 sync:edge 生成
```

## 数据流

```
编辑器 ─保存草稿→ surveys.draft（演示里用 localStorage；落库的 PATCH 草稿接口尚未写）
POST /api/publish     compileSurvey → 通过则写不可变版本快照 (survey_versions: schema + compiled)；草稿没变则幂等
GET  /api/survey?id=  返回"答题者视图"（剥离敏感字段）+ versionId   ← 可 CDN 短缓存
浏览器                createSession(compiled).setAnswer / next / back：全部在本地用引擎算，渲染层只画视图
POST /api/submit      幂等(submissionId) → adjudicate 从零重算（路径回放、剔除隐藏题答案、必填+校验）→ 落库三态答案
统计                  computeStats(compiled, responses)
```

## 本里程碑新增

| 模块 | 要点 |
|---|---|
| **session** | 草稿自动保存与恢复（含 submissionId、seed，刷新后选项顺序不变）；沿真实路径返回；网络失败→`retry` 保留答案并复用同一 submissionId；服务端拒绝→错误映射回题目并退回出错页；路径失真→回到首页重走；storage 缺失/抛错不影响使用 |
| **Vue 组件** | 单选/多选(含互斥项自动处理)/下拉/文本(**输入法组合态不打断**)/数字/量表/日期/矩阵(手机端用"每行一张卡片")；校验"首次不打扰"：点下一页、服务端拒绝、或该题失焦后才提示；触控热区 ≥44px；深色模式、减少动效；`prefers-color-scheme` 自动切换 |
| **安全** | 题干等用 Vue 插值渲染（自动转义），未使用 `v-html`；提交体 ≤1MB；env 只收有限的字符串；错误细节只进日志不回传；答题者视图递归剥离敏感键 |
| **backend** | 业务与存储解耦（`db` 依赖注入），内存版用于测试/演示；HTTP 层只用 Web 标准 Request/Response，Node/Deno 通用；CORS 白名单 |
| **stats** | 单选/多选(比例和可>100%，已标注)/数字/量表分布/矩阵逐行/日期范围；旧版本没有的题不进分母；已停用选项单列；无效答卷默认排除 |
| **迁移 0002** | `responses` 除 `valid` 外不可改；常用索引；`updated_at` 触发器 |

## 里程碑 3 新增：编辑器

| 模块 | 要点 |
|---|---|
| **规范化模型** | 文档拆成 `root/pageOrder/pages/pageQuestions/questions`，不可变 + 深度冻结 + 结构共享（改一题只换一个节点引用）；每次事务后检查不变量（id 唯一、父子一致、无孤儿），不通过整体拒绝 |
| **原子操作与命令** | 7 种可逆原子操作（set / 页与题的增删移）；UI 只发"意图命令"（addQuestion、deleteQuestion、moveQuestion、duplicateQuestion、pasteQuestions、changeType、setItemsFromText…），命令生成一组操作作为一个事务 |
| **撤销重做** | 一个事务 = 一个撤销步；同字段连续输入按 `mergeKey`+时间窗合并；深度上限 200；每步记录前后选区，撤销后选区一并恢复；新命令清空重做栈 |
| **引用索引** | 谁引用了谁（显示条件、必答条件、校验、跳转、题干 `{{ref:…}}`，细到选项/矩阵行）；删除被引用的题/页默认拒绝并列出影响面，`force` 后引用变成诊断错误，且整体可撤销 |
| **诊断** | 就是发布时用的 `compileSurvey`，错误/警告按文档路径映射回题目/页面/字段，大纲上有红/黄点，"问题"面板点击定位；因此"编辑器说能发布"与"发布真的能过"是同一件事 |
| **粘贴/复制** | 新 id、变量名自动加 `_copy`；被复制的这批题之间的引用重映射到新 id，指向外部的引用保持 |
| **批量编辑选项** | 一行一个；同名项保留原 id（条件引用与历史答卷不受影响），删除了仍被引用的选项会警告 |
| **条件构造器** | 模型 ⇄ 引擎表达式 AST。算子随题型收窄（单选/多选/数字/日期/文本/矩阵共 6 套，合计 40 余种比较），所以"类型不匹配"在构造阶段就不会出现；条件组最多 3 层；可引用的题按位置限制（只能引用前面的题；跳转条件含本页）；无效草稿只留在界面、不写入文档；手写的高级表达式原样只读保留，不静默改写；自动生成中文描述 |
| **界面** | 大纲（拖拽或 ↑↓ 排序，一次放下 = 一步）+ 画布内联编辑 + 属性面板 + 问题面板 + 预览（同一引擎、同一渲染器）；Ctrl/⌘+Z、Shift+Z、Delete；防抖自动保存；导入/导出 JSON；发布走真实 `publishSurvey` |

## 已验证 / 未验证（请务必区分）

**已验证（自动化）**：198 项单元与集成测试（其中 editor-core 84 项，含 8 组种子固定的随机命令序列：不变量恒成立、全部撤销 = 初始文档、全部重做 = 终态、逐步撤销与当时快照一致；条件构造器对 40 余种算子逐个做 build → 引擎编译 → parse → build 的往返）；编辑器在真实 Chromium 里的端到端流程（添加/撤销/重做、输入合并、条件构造与回显、无效草稿不入库、删除被引用的题的确认框与定位、拖拽排序、快捷键、跳转、预览、发布、刷新恢复草稿、窄屏无溢出、零控制台错误）；vendor 副本在 Node 下的完整流程；演示应用在真实 Chromium（390×844 手机视口）里的端到端流程——必填拦截、条件追问出现/消失并带入分数、多选互斥、矩阵、格式校验、提交、统计、刷新后草稿清理，且页面零控制台错误。

**未验证**：
- `supabase/migrations/*.sql`、`supabase-db.js`、`functions/api/index.ts` **没有**在真实 Supabase / Deno 上运行过（本地环境没有 Deno 与 Supabase）。逻辑已被内存 db 与 vendor 冒烟测试覆盖，但 SQL 语法、RLS 行为、`supabase-js` 调用细节需要你在测试项目里实测。
- 编辑器：**协同编辑没有做**（模型与操作可逆、可序列化，为 OT/CRDT 留了口，但没有实现）；触屏拖拽未测（有 ↑↓ 按钮作替代）；屏幕阅读器未测；只在 Chromium 上跑过。
- 屏幕阅读器与真机微信内置浏览器未测；iOS/安卓输入法只对"组合态"做了处理，未真机验证。

## 已知限制（诚实清单）

- **seed 由客户端生成**并随提交上传，服务端没有记录发放过的 seed，因此无法证明"这个 seed 是服务端发的"。对普通问卷无影响（乱序只影响展示）；做考试前需要加"会话"（服务端发 token+seed+开始时间）。
- **没有限流/防刷/验证码**，也没有"每人限填一次"（需要身份维度：登录或 OpenID）。公开部署前至少要在网关加限流。
- **提交校验不检查题目是否被"提交者答题时的旧页面"展示过**：旧版本页面在新版本发布后仍可提交，答卷会绑定旧版本（这是设计内的，统计按题 ID 对齐）。
- 统计是**内存里算**（拉全部答卷），适合几千份以内；更大规模需要 SQL 聚合/预聚合（设计文档里的管道，尚未实现）。
- 编辑器未覆盖：校验规则（minLength/pattern 等）的可视化编辑（已有规则会保留但界面不显示）、题干 `{{ref:…}}` 占位符的插入器（目前需手写，画布里显示原文）、页面/题目的富文本、主题样式、多语言。
- 未实现：选项级显示条件、配额、考试/测评/投票专项、文件上传、导出、多语言、完整无障碍审计。
- 依赖图仍是题目粒度（可能对极少数选项级条件误报环）。

## 部署到 Supabase（建议步骤，均未实测）

1. 在测试项目依次执行 `0001_init.sql`、`0002_hardening.sql`。
2. `npm run sync:edge && supabase functions deploy api --no-verify-jwt`（取卷/提交是公开接口；发布接口在代码里自行校验 JWT）。
3. 函数环境变量：`ALLOWED_ORIGINS=https://你的域名`（生产务必设置）；`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY` 由平台注入。
4. 前端：`fetch('<project>.functions.supabase.co/api/survey?id=…')` 取卷，`createSession` 的 `submit` 里 POST `/api/submit`（参照 `renderer/demo/App.vue`，把内存 `submitResponse` 换成 fetch）。

## 下一步建议（里程碑 4）

二选一：① 草稿保存接口 + 校验规则编辑器 + 占位符插入器，把编辑器接上 Supabase；② "会话 + 限流/身份"，为考试与防重复打底。
