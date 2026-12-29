# OA Web 示例工程（Vue3 + Supabase）

演示：**登录、路由守卫、权限指令、附件上传、多级会签审批、催办与转交、通知公告**，并配套完整的数据库迁移（角色权限、RLS、私有存储桶、审批 RPC）。

> - v1.1：会签/或签审批、通知公告（已读回执、部门定向、站内通知实时推送）
> - v1.2：多级审批（流程模板：先主管、后人事）、催办、转交/改派、审批记录、超时提醒
>
> 升级见文末「版本升级」。

## 目录结构

```
oa-web/
├── index.html
├── vite.config.js
├── .env.example                 # 复制为 .env.development / .env.production
├── supabase/
│   ├── migrations/
│   │   ├── 001_oa_schema.sql                  # 基础：角色权限、资料、请假、附件、存储桶
│   │   ├── 002_countersign_announcements.sql  # 会签审批、公告、站内通知
│   │   └── 003_multistage_urge_transfer.sql   # 多级流程模板、催办、转交、审批记录、超时提醒
│   └── tests/
│       ├── behave.py            # 119 项行为测试（嵌入式 PostgreSQL，模拟不同角色，含 v1.1 升级路径）
│       └── supabase_stub.sql    # 测试用的 auth/storage 桩
├── deploy/
│   ├── Caddyfile.example        # 站点反代示例
│   └── deploy.sh                # 构建 + 原子发布 + 可回滚
└── src/
    ├── main.js                  # 入口；缺环境变量时给出明确提示
    ├── App.vue                  # 会话失效时自动回登录页
    ├── lib/supabase.js          # 客户端（只用 anon key）
    ├── stores/auth.js           # 会话、资料、权限；can() / hasRole()
    ├── stores/notifications.js  # 未读通知/公告数，Realtime 推送 + 60 秒轮询兜底
    ├── router/index.js          # 路由表 + beforeEach 守卫 + safeRedirect
    ├── directives/index.js      # v-permission / v-role
    ├── services/attachments.js  # 上传、列表、签名下载、删除
    ├── components/              # AppLayout、FileUploader、AttachmentList、StatusTag、ApprovalProgress、ApprovalTimeline
    ├── views/                   # Login、Dashboard、LeaveList/Detail、Announcement List/Detail/Edit、
    │                            # NotificationList、AdminUsers、403、404
    └── styles/main.css
```

## 快速开始

```bash
# 1. 数据库：按顺序各执行一次（Studio 的 SQL Editor，或 psql）
#    docker exec -i supabase-db psql -U postgres -d postgres < supabase/migrations/001_oa_schema.sql
#    docker exec -i supabase-db psql -U postgres -d postgres < supabase/migrations/002_countersign_announcements.sql
#    docker exec -i supabase-db psql -U postgres -d postgres < supabase/migrations/003_multistage_urge_transfer.sql
#    注意：每份迁移按顺序执行一次。003 可重复执行；001、002 在后续迁移之后不要再跑
#    （旧版函数会覆盖新版，并因旧列已删除而报错）。

# 2. 在 Studio → Authentication 创建第一个账号，然后执行（见迁移文件末尾注释）：
#    update public.profiles set role='admin' where id=(select id from auth.users where email='你的邮箱');

# 3. 前端
cp .env.example .env.development      # 填 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
npm install
npm run dev                           # http://localhost:5173
```

> 本地开发连的是内网服务器上的 Supabase 时，要确保 `API_EXTERNAL_URL`/`SITE_URL` 等与访问方式一致，否则登录跳转会异常。

## 权限是怎么流转的

```
role_permissions（数据库）──my_permissions() RPC──► auth store.permissions
                                                      │
        ┌───────────────────────┬─────────────────────┴───────────────┐
   路由 meta.permissions     v-permission 指令                 业务条件 v-if
   （beforeEach 拦截）       （按钮/区块显隐）                （如「轮到我审批」）
```

- **前端判断只负责体验**（不显示用不了的入口）。**真正的安全边界是数据库 RLS 和存储策略**：就算有人用浏览器控制台绕过界面，没有权限的数据也读不到、改不了。
- 新增权限点：往 `role_permissions` 插一行 → 在路由 meta 或模板里使用同名字符串即可，无需发版改角色表。
- 新增角色：往 `roles` 插一行，再配置它的权限点。

### 指令用法

```vue
<button v-permission="'leave:create'">新建申请</button>
<button v-permission="['leave:approve','user:manage']">任一权限即可</button>
<button v-permission.disable="'leave:create'">无权限时置灰而非隐藏</button>
<div v-role="'admin'">仅管理员</div>
```

### 路由守卫做了什么

1. 首次进入等待会话与权限加载完成（避免刷新时闪烁/误踢）
2. 未登录 → `/login?redirect=原地址`；登录后只允许跳回站内路径（`safeRedirect` 防开放重定向）
3. 已登录访问 `/login` → 直接回首页
4. 父子路由 meta 逐层校验，不满足 → `/403`

## 附件上传的设计要点

| 点 | 做法 |
|----|------|
| 存储桶 | 私有；下载走 60 秒有效的签名链接 |
| 路径 | `<上传者ID>/<请假ID>/<随机uuid>.<扩展名>`；中文原名存在 `attachments.file_name`，下载时还原 |
| 写入限制 | 存储策略要求第一级目录必须等于自己的 ID，且有 `attachment:upload` 权限 |
| 读取限制 | 能看到对应申请，才能看到附件元数据与文件 |
| 三层校验 | 前端预校验（体验）→ 桶的大小/类型限制 → RLS（最终防线） |
| 失败回滚 | 文件传成功但元数据写入失败，会自动删掉已传文件 |
| 大小一致 | 前端 `MAX_FILE_SIZE`、桶 `file_size_limit`、Caddy `request_body max_size`、Storage 服务的全局 `FILE_SIZE_LIMIT` 四处要协调 |


## 多级审批（先主管、后人事）

**模型**

```
leave_requests（申请，current_stage 指向当前级别）
 ├─ approval_stages  每份申请的级别快照：名称 / 会签或或签 / 限定角色
 ├─ approval_tasks   每位审批人一条任务：waiting（未轮到）→ pending（待办）→ approved / rejected / skipped
 └─ approval_events  审批记录（提交、通过、驳回、进入下一级、转交、催办、提醒、办结…）
```

- 申请提交时，按**流程模板**把每一级的任务都建好：第 1 级是 `pending`，后续级别是 `waiting`。
- 本级办结（会签：全部通过；或签：任一人通过）后，自动激活下一级并通知那一级的审批人；全部级别办结才算通过。
- 任何一级任何一人驳回 → 整单驳回，本级其余待办和后续级别全部作废。
- 「待我审批」只包含 `pending` 任务，所以后续级别的审批人在轮到之前不会被打扰，也不能越级审批。
- 申请保存的是**级别快照**，之后修改流程模板不影响已在途的申请。

### 流程模板（默认 `leave_standard`）

| 级别 | 名称 | 限定角色 | 方式 | 触发条件 | 最多选 |
|------|------|----------|------|----------|--------|
| 1 | 部门主管 | manager | 会签 | 必经 | 3 人 |
| 2 | 人事 | hr | 或签 | 请假满 3 天 | 2 人 |

员工提交时，每一级由申请人从该角色的候选人里选；天数不足的级别不显示也不允许提交。服务端会再校验角色、权限、在职状态、人数上限，以及「同一人不能出现在多个级别」。

模板是只读给前端的，用 SQL 调整即可，无需发版：

```sql
-- 改成：满 5 天才需要人事
update approval_flow_stages set min_days = 5 where flow_code = 'leave_standard' and stage = 2;

-- 第 1 级改为不限角色（任何有审批权限的人都可选）
update approval_flow_stages set role = null where flow_code = 'leave_standard' and stage = 1;

-- 新增第 3 级：总经理（或签，满 7 天），需先有 'gm' 角色
insert into approval_flow_stages (flow_code, stage, name, role, mode, min_days, max_approvers)
values ('leave_standard', 3, '总经理', 'gm', 'any', 7, 1);
```

### RPC 一览（前端对申请和任务只读，所有变更走 RPC）

| RPC | 作用 |
|-----|------|
| `submit_leave(类型, 起, 止, 天数, 事由, stages, flow)` | 原子创建申请、级别、任务；`stages` 形如 `[{"stage":1,"approvers":[uuid,...]}, ...]` |
| `decide_leave_task(leave, decision, comment)` | 审批；对申请行加锁防并发；驳回必须填意见；本级办结后自动进入下一级 |
| `cancel_leave(leave)` | 申请人撤销；作废待办与未开始的任务 |
| `urge_leave(leave)` | 催办（见下） |
| `transfer_task(task, to, reason)` | 转交 / 改派（见下） |
| `list_approvers(role)` | 候选审批人，可按角色过滤 |
| `remind_overdue_tasks(hours)` | 超时提醒，仅供定时任务调用，前端不可调用 |

## 催办

申请人可在详情页催办**当前级别**还没处理的审批人：

- 任务激活满 **1 小时**后才能催；同一任务两次催办至少间隔 **2 小时**（防止刷屏）
- 只通知当前级别的待办审批人，不会打扰还没轮到的下一级
- 被催的任务会累计「已被催办 n 次」，审批记录里留痕
- 冷却中点击会提示「请 N 分钟后再试」

## 转交 / 改派

- **转交**：审批人把自己的待办转给别人（出差、休假）。**改派**：拥有 `user:manage` 的管理员可改派任何人的待办（如审批人离职）。
- 对象必须满足**该级别**的条件（角色匹配、有审批权限、在职），不能是申请人，也不能已在本申请的名单里
- 审批人自己最多转交 3 次，防止来回踢皮球；管理员不受限制
- 转交后：原审批人不能再审批，但仍能打开申请（通知链接不会失效）；新审批人收到通知，申请人也会收到「审批人已变更」；审批记录写明「谁 → 谁：原因」
- 转交会重置该任务的计时（催办与超时提醒从头算）

## 超时提醒（需要定时任务）

`remind_overdue_tasks(24)` 会提醒「待办超过 24 小时」的审批人，同一任务每 24 小时最多提醒一次。需要自己调度，任选一种：

```bash
# 方式 A：服务器 crontab（每天 9:00）
0 9 * * * docker exec supabase-db psql -U postgres -d postgres -c "select public.remind_overdue_tasks(24)"

# 方式 B：在库里启用 pg_cron 后（自托管镜像是否内置需自行确认）
select cron.schedule('oa-remind', '0 9 * * *', 'select public.remind_overdue_tasks(24)');
```
按自然小时计算，不区分工作日和节假日；需要的话可在函数里加日历判断。

## 通知公告

**公告**：类别（通知/制度/活动）、置顶、到期自动下架、全员或指定部门可见、可带附件。
- 草稿 → 发布 → 归档；只有 `announcement:manage`（默认人事、管理员）能写
- 员工只能看到「已发布、未过期、范围包含自己部门」的公告，由 RLS 保证
- 打开详情自动记为已读；管理者可看「已读 x / 总数」和未读名单
- 正文按**纯文本**存储和展示，不渲染 HTML，避免 XSS

**站内通知**：审批待办、审批进度、办结结果、撤销、新公告，都由数据库函数写入（前端不能伪造，只能改自己的「已读」状态）。侧边栏角标通过 Realtime 实时更新，并有 60 秒轮询兜底。

新增权限点：`announcement:read`（所有角色）、`announcement:manage`（人事、管理员）。

## 行为测试

```bash
pip install pgserver psycopg2-binary
python3 supabase/tests/behave.py       # 119 项，约 20 秒
```
覆盖：多级流转与自动激活、会签/或签、驳回/撤销的级联作废、流程校验（角色/人数/天数/重复）、催办冷却、转交规则与次数限制、管理员改派、超时提醒、审批记录可见性、越权写入、角色提权、存储路径隔离、公告可见范围/过期/部门定向、通知防伪造、匿名访问，以及**从 v1.1 数据升级**的迁移路径。
改动权限或审批逻辑后建议重跑；我也用「故意删掉角色校验和转交次数限制」的方式验证过，测试能抓出这些回归。
测试使用简化的 `auth` / `storage` 桩，只验证 SQL 与 RLS 逻辑；真实 Storage API、Realtime 需在测试环境另行验证。

## 版本升级

**通用步骤**：先备份数据库 → 按顺序执行缺少的迁移 → 同步部署新前端 → 验证。前后端必须同时升级（旧前端调用的是已被替换的 RPC）。

| 从 | 要执行 | 说明 |
|----|--------|------|
| v1.0 | 002、003 | 002 把旧的单审批人迁成审批任务并删除 `approver_id` 列 |
| v1.1 | 003 | 003 为旧申请补一个「第 1 级」（沿用原来的会签/或签方式），补齐任务激活时间，并删除 `approval_mode` 列。**旧的审批记录不会回填**，审批记录从 v1.2 起才有 |

升级后建议验证：新建一单 2 天（只走主管）和一单 3 天（主管 → 人事）的申请，分别审批到办结；再试一次催办和转交。

## 部署

```bash
cp .env.example .env.production       # 填生产地址
./deploy/deploy.sh user@192.168.1.50 /home/user/oa/web
```

站点配置参考 `deploy/Caddyfile.example`（SPA 回退 `try_files`、静态资源长缓存、index.html 不缓存）。

## 已知限制 / 可扩展方向

- `supabase-js` 的 `upload` 不提供进度回调，所以界面显示「上传中…」；要进度条可改用 TUS 断点续传或 XHR 直传签名地址。
- 管理员页面只能改角色/在职状态。**在界面里直接创建账号**需要 `service_role` 权限，应放到 Edge Function 或内部后端，**切勿把 service_role key 放进前端**。
- 离职账号：除了把 `is_active` 置为否（权限立即全部失效），建议同时在 Studio 里把该用户 Ban 掉，让登录本身被拒绝。
- 流程模板目前只有请假一种（`leave_standard`），且需用 SQL 维护；要支持报销、用章等多种流程，可复用同一套 `approval_*` 表，把 `leave_requests` 抽象成通用的「申请单」。
- 审批人**委托/代理人**（长期代批）、**加签**（审批中途临时增加审批人）、**退回修改**未实现，可在现有的任务与事件模型上扩展。
- 超时提醒按自然小时计算，不区分工作日。
- 公告正文是纯文本；如需富文本，请用经过白名单过滤的 Markdown 渲染（如 DOMPurify），不要直接 `v-html`。
- 通知不会自动清理，建议定期删除 90 天前的已读通知。
- 孤儿文件：删除申请会级联删附件元数据，但存储对象不会自动删除，建议定期跑清理任务（对比 `storage.objects` 与 `attachments.storage_path`）。
- 迁移脚本是针对自托管 Supabase 的通用 SQL，上线前请在测试库跑一遍，并用不同角色的账号验证越权场景（见下）。

## 上线前的越权测试清单

- [ ] 员工 A 看不到员工 B 的请假和附件（直接请求 B 的申请 ID 也应返回空）
- [ ] 员工不能把自己改成 admin（调用 `admin_set_role` 报无权限；直接 update `profiles.role` 被列级授权拒绝）
- [ ] 审批人只能处理分配给自己的申请，且改不了天数/事由
- [ ] 已通过/已驳回的申请不能再次改状态
- [ ] 往别人的目录上传文件被拒绝
- [ ] 停用账号后，原有 token 访问任何业务数据都为空
- [ ] 匿名（未登录）请求读取任何业务表都被拒绝
- [ ] 会签：一人通过整单仍待审批，全部通过才办结；任一人驳回整单驳回且其余待办消失
- [ ] 审批人不能直接 update 申请状态，只能走 `decide_leave_task`
- [ ] 多级：2 天的申请只走主管；3 天的申请主管全部通过后才轮到人事，人事此前收不到通知也不能越级审批
- [ ] 任一级驳回，后续级别的任务全部作废；撤销只通知当前待办的人
- [ ] 催办：刚提交不能催，冷却期内不能连催，不会打扰未开始的级别
- [ ] 转交：对象角色必须匹配该级别；不能转给申请人或名单里的人；转出后原审批人不能再审批
- [ ] 管理员可改派他人待办；员工不能改流程模板
- [ ] 同一申请的审批人互见进度，无关员工看不到
- [ ] 非目标部门的员工看不到定向公告，也收不到推送
- [ ] 过期公告对员工消失；草稿对员工不可见
- [ ] 员工不能发布公告、不能看已读统计
