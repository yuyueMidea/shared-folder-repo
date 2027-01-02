# Shop · 电商微服务部署与验证

适合本地开发、教学和故障演练。五个 Node.js 22 / Express 进程用同一个参数化 Dockerfile 分别构建，镜像只复制对应服务入口、公共模块和验证脚本。每个业务服务有独立 PostgreSQL 库和账号。单笔订单仅含一种 SKU，下单后自动触发模拟支付，金额单位为人民币分。全部演示数据保留在本机，不对接真实支付渠道。

## 1. 从零启动

1. Windows 11 安装并启动 [Docker Desktop](https://www.docker.com/products/docker-desktop/)，选择 Linux 容器，可使用 WSL 2 后端。Linux 安装 Docker Engine 和 Compose v2 插件。建议分配至少 4 GB 内存。宿主机不用装 Node.js、数据库或消息队列。
2. 解压 ZIP，进入含 compose.yaml 的 shop 目录。确保 8080 端口空闲，首次构建能访问 Docker Hub 和 npm。先在终端确认如下命令正常，第二条应包含 Server 信息，第三条应列出 --wait。

```sh
docker compose version
docker version
docker compose up --help
```

3. Windows 双击 start.cmd，或进入项目目录在 PowerShell 执行以下命令。

```powershell
.\start.cmd
```

Linux / macOS 执行以下命令。

```sh
sh start.sh
```

脚本首次按 .env.example 生成 .env，每个密钥使用 32 字节随机数。已有文件会保留。随后验证配置、构建镜像、启动并等待健康，再在网关内执行端到端测试。等待容器健康的上限为 180 秒，镜像下载和构建时间另计。Windows 启动器只为该次 PowerShell 进程指定执行策略。如公司限制脚本，使用下方手动流程。

**手动启动**　首次复制 .env.example 为 .env，填满所有空值，每项使用不同的随机 64 位十六进制字符串。可用密码管理器生成。不要将密钥写进源码或提交 .env。已运行过启动脚本可直接复用配置。

```sh
docker compose config --quiet
docker compose up -d --build --wait --wait-timeout 180
docker compose exec -T gateway node scripts/smoke.js
```

脚本会实际创建两个随机账号、四张订单，净消耗两件 KB01。请在独立测试环境运行，测试期间避免其他人同时修改该商品库存。日常启动可用 docker compose up -d --wait，无需重复造数据。

## 2. 验收

```sh
docker compose ps
docker compose logs --tail 60
```

应有 8 个 healthy 容器。浏览器打开 [全链路健康检查](http://127.0.0.1:8080/health) 查看 ok 为 true，三个异步服务 broker 为 true，商品服务 cache 为 true。打开 [商品列表](http://127.0.0.1:8080/api/products) 应返回 KB01、MS01、EMPTY。根路径没有网页。改变端口后相应修改 URL。

冒烟测试看到以下结果即通过，实际日志还含订单 UUID。

```text
PASS health
PASS authentication
PASS success PAID
PASS decline PAYMENT_FAILED
PASS success OUT_OF_STOCK
PASS retry PAID
PASS idempotency, inventory compensation and user isolation
ALL PASS
```

容器内测试经网关回环地址调用，宿主机访问 /health 可额外验证宿主机端口映射。每个应用都有 /live 和 /ready。前者检查进程，后者检查核心能力，业务服务会执行 SELECT 1。Redis、RabbitMQ 降级时仍保留可用接口，网关 /health 会返回 503 并标出异常服务。监控还应检查积压、死信与订单等待时长。

## 3. 组件职责与配置

| Compose 服务 | 容器端口 | 职责和持久化 |
|---|---:|---|
| gateway | 3000 | 唯一宿主机入口，路由白名单、签名校验、超时、熔断、请求 ID |
| users | 3000 | 注册、登录、个人资料，users 库 accounts，密码独立盐和 scrypt |
| products | 3000 | 目录、条件扣库存、释放库存，products 库 products 和 reservations |
| orders | 3000 | 创建、查询、驱动状态转换，orders 库 orders |
| payments | 3000 | 模拟扣款与拒付，payments 库 payments，每单唯一 |
| postgres | 5432 | 单实例四库，pg 卷持久化，首次空卷执行 scripts/init.sql |
| redis | 6379 | 缓存目录标题和价格 60 秒，库存实时查库，缓存可丢弃 |
| rabbitmq | 5672 | 三条工作队列和 dead 队列，固定 hostname 并挂载 mq 卷 |

Compose 默认网络按服务名解析。业务进程不直接查询其他服务数据库。网关通过 HTTP 访问各服务，订单流程只通过 RabbitMQ 传递业务事件。服务代码在 services/，数据库连接和事务在 shared/db.js，消息可靠性逻辑在 shared/bus.js，日志和 HTTP 公共逻辑在 shared/http.js。

| 配置 | 用途 |
|---|---|
| GATEWAY_PORT | 默认 8080，仅绑定 127.0.0.1 |
| ADMIN_PASS、USERS_PASS、PRODUCTS_PASS、ORDERS_PASS、PAYMENTS_PASS | PostgreSQL 初始管理员和各库角色密码 |
| MQ_PASS、CACHE_PASS | RabbitMQ 的 shop 用户、Redis 密码 |
| AUTH_SECRET、INTERNAL_KEY | 用户服务和网关共享签名密钥、网关调用内部 HTTP 凭据 |

独立交付时可用 docker compose build orders 等命令单独构建。脱离 Compose 运行时应用默认监听 PORT=3000。按 compose.yaml 为相应容器传入 PGHOST、PGUSER、PGDATABASE、PGPASSWORD、AMQP_URL、REDIS_URL 及相关密钥。可在 gateway.environment 内设置 USERS_URL、PRODUCTS_URL、ORDERS_URL、PAYMENTS_URL 指向外部 HTTP 服务根地址，不带尾斜线。配置更新用 docker compose up -d 重建受影响容器。仅 restart 不加载新环境变量。已初始化数据库和 RabbitMQ 卷不会因更改 .env 自动重置账号密码，先通过对应系统轮换凭据并同步配置，保留原始密钥备份。

## 4. 手动调用 API

以下为 Windows PowerShell 示例。注册后获取有效期 1 小时的 Bearer 令牌，每次新订单生成新键。超时或网络中断时，保留原键和原请求体重发。

```powershell
$base = 'http://127.0.0.1:8080/api'
$body = @{email = "$([guid]::NewGuid())@example.invalid"; password = [guid]::NewGuid().ToString()} | ConvertTo-Json
Invoke-RestMethod "$base/users/register" -Method Post -ContentType 'application/json' -Body $body
$login = Invoke-RestMethod "$base/users/login" -Method Post -ContentType 'application/json' -Body $body
$headers = @{Authorization = "Bearer $($login.token)"; 'Idempotency-Key' = [guid]::NewGuid().ToString()}
Invoke-RestMethod "$base/products"
$payload = @{sku='KB01'; qty=1; scenario='success'} | ConvertTo-Json
$order = Invoke-RestMethod "$base/orders" -Method Post -Headers $headers -ContentType 'application/json' -Body $payload
$order
for ($i=0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  $result = Invoke-RestMethod "$base/orders/$($order.id)" -Headers $headers
  if ($result.status -in @('PAID','OUT_OF_STOCK','PAYMENT_FAILED')) { break }
}
$result
if ($result.status -eq 'PAID') { Invoke-RestMethod "$base/payments/$($order.id)" -Headers $headers }
```

| 方法和路径 | 权限 | 说明 |
|---|---|---|
| POST /api/users/register | 公开 | email、password（8～128 字符），201，重复邮箱 409 |
| POST /api/users/login | 公开 | 同上，200 返回 token |
| GET /api/users/me | 登录 | 当前用户 ID 和邮箱 |
| GET /api/products | 公开 | 商品数组，price 单位为分 |
| POST /api/orders | 登录 | Idempotency-Key 必填，8～80 位字母、数字、下划线或短横线。JSON 包含 sku、qty（整数 1～100）、可选 scenario |
| GET /api/orders | 登录 | 本人最近 50 单 |
| GET /api/orders/{id} | 登录 | 按订单 UUID 查状态 |
| GET /api/payments/{id} | 登录 | 按订单 UUID 查支付结果，尚未生成或非本人返回 404 |

创建订单返回 202 表示订单及待发送事件已保存。最终结果通过查询获得。scenario 默认为 success，decline 模拟拒付，retry 模拟前两次超时。金额由商品服务计算。重复键且内容一致返回原订单，不同返回 409。未知商品与库存不足均进入 OUT_OF_STOCK。

## 5. 消息、补偿与故障隔离

1. 订单服务在同一事务插入 PENDING_STOCK 和 reserve 事件。商品服务用带库存条件的 UPDATE 原子扣减，成功落预留记录并返回 reserved，失败返回 unavailable。
2. 订单服务收到 reserved 后转为 PENDING_PAYMENT 并发出 charge。支付服务写入以订单号为主键的支付记录，再发出 paid 或 declined。
3. 成功转 PAID。拒付先转 RELEASING，商品服务按预留记录回补一次库存，返回 released 后订单才转 PAYMENT_FAILED。
4. 各服务用本库 outbox 保存待发事件，轮询间隔 250 毫秒。发布使用持久化消息、mandatory 和 publisher confirm，确认后删除。中断可能导致重复投递。消费者用 inbox 的事件 ID 和尝试次数联合去重，业务与后续事件提交后才 ACK。每次处理失败回滚到保存点，延迟 1、2、4 秒再试，第四次失败后转 dead。无法解析的消息直接死信。数据库连接中断时保留原消息重投，基础设施重连与业务重试分开。
5. 每个下游单独限制 40 个并发 HTTP 请求，超时 3.5 秒，连续三次异常后暂停调用 5 秒。各应用有独立连接池和 320 MB 容器内存上限。Redis 不可用时目录回源。RabbitMQ 不可用时可保存订单，恢复后继续发布。长时间中断需关注数据库磁盘容量。

### 停机恢复演练

确保无人同时操作演练脚本。先执行第一组命令，预期打印 PENDING_PAYMENT。此时 /health 降级，商品查询仍可用。

```sh
docker compose stop payments redis
docker compose exec -T gateway node scripts/recovery.js begin
docker compose exec -T rabbitmq rabbitmqctl list_queues name messages_ready messages_unacknowledged
```

恢复后应打印同一订单 UUID 和 PAID。测试标识和令牌短暂存放于网关容器 /tmp，完成后删除，两步之间请保留该容器并在一小时内完成。

```sh
docker compose start payments redis
docker compose exec -T gateway node scripts/recovery.js finish
docker compose ps
```

### 日志、重启与排错

应用写 JSON 到标准输出，Docker json-file 驱动按容器收集，单文件 10 MB、保留 3 份。通过请求响应头 x-request-id 对照日志 id，异步事件也携带这个值。以下命令可在项目目录使用。

```sh
docker compose logs --tail 100 -f gateway orders products payments
docker compose restart payments
docker compose up -d --build --no-deps orders
docker compose exec -T rabbitmq rabbitmqctl list_queues name messages_ready messages_unacknowledged
docker compose exec -T postgres psql -U postgres -d orders -c "SELECT dest,count(*),min(due) FROM outbox GROUP BY dest"
docker compose exec -T postgres psql -U postgres -d orders -c "SELECT status,count(*) FROM orders GROUP BY status"
```

- 跟踪日志按 Ctrl+C 退出。进程退出由 unless-stopped 自动重启，手动停止需 start。仅被标记 unhealthy 时 Docker 不会自动重启，先看日志再处理。
- 启动失败先查 docker compose ps -a 和 docker compose logs --tail 100。端口冲突修改 .env 中 GATEWAY_PORT，重新 up。拉取失败检查网络和镜像源。数据库异常先核对原 .env 和卷，避免误删数据。
- 若 dead 出现消息，用 dead_letter 日志定位订单和失败服务，核查各库订单、库存预留和支付状态。先修复原因，再人工对账补偿。死信不会自动再投递，直接重发相同尝试编号可能被去重。未处理的死信可能让订单停在中间状态。
- docker compose down 停止并删除容器和网络，保留数据库与消息卷。只有确定丢弃全部演示数据时才使用 docker compose down -v，该命令不可逆。

## 6. 验证范围与上线边界

本项目提供本地演示和故障验证。已用 Compose v2.39.4 做配置解析，并以独立 Node 进程连接真实 PostgreSQL 17、Redis 8、RabbitMQ 4 测试。Compose 配置使用 Redis 7。当前验证环境没有 Docker 守护进程，未执行容器构建、容器网络和 Windows 启动器测试。

真实上线需替换模拟支付和客户端场景选择，接入渠道幂等扣款、签名回调、主动查单、超时取消和对账。另需落实 HTTPS、登录限速、令牌撤销、分服务凭证和队列权限、密钥托管、镜像及依赖版本锁定、迁移与备份恢复、inbox 清理、集中日志与告警。单主机、单 PostgreSQL 实例、单 RabbitMQ 节点均有共享故障风险。未实现跨主机高可用。

联调记录（Node.js 22.24.0，PostgreSQL 17.12，Redis 8.0.2，RabbitMQ 4.0.5）如下。自动验收覆盖鉴权、支付、拒付回补、售罄、两次重试、并发幂等和跨用户隔离。另行停止支付和缓存进程，再恢复，确认同一订单从 PENDING_PAYMENT 变为 PAID。最后在隔离测试队列注入未知事件，确认首次处理和三次重试失败后由 dead 队列收到原事件 ID。死信测试未加入默认启动脚本，以免干扰已有消息。
