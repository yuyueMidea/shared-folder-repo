# 折页 · 本地私有知识库问答系统

适合个人电脑上的中文制度、技术手册、项目记录和文本型附件。浏览器、FastAPI、SQLite 和默认向量模型都在一台机器上运行。示例内容为虚构数据。原始文件、抽取文本、向量和问答都存入本地数据库。

## 1. 从零启动

建议使用 64 位 Python 3.11 或 3.12。前端已构建，运行时无需 Node、Docker、GPU 或 API Key。首次安装依赖需要访问 Python 包源。安装完成后默认模式可以断网使用。

**Windows 11** 解压到当前用户有写权限的目录，例如 `D:\Zheye`。双击 `start.bat`，出现 Uvicorn running 后，用 Firefox 或 Chrome 打开 [http://127.0.0.1:8765](http://127.0.0.1:8765)。关停时在窗口按 Ctrl+C。脚本优先使用 py -3，机器有多个 Python 版本时，可在项目根目录打开 PowerShell 指定版本。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py
```

**Linux / macOS** 在解压目录执行 `sh start.sh`。如系统缺少 venv，请安装对应 Python 的 venv 组件。也可手动执行以下命令。

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python run.py
```

启动脚本仅在首次运行安装依赖。更新 requirements 后请手动重装。全离线部署时，先在相同系统、CPU 架构和 Python 版本的联网机器上执行 `python -m pip download -r requirements.txt -d wheels`，把 wheels 一并带入内网。在目标虚拟环境用 `python -m pip install --no-index --find-links wheels -r requirements.txt` 后直接运行 `python run.py`。神经模型及其推理服务需单独准备。

### 五分钟验收

1. 打开 [服务状态](http://127.0.0.1:8765/api/status)，查看 engine、embedding、reranker、chat。默认首次创建「团队手册 · 示例」并导入三份资料。若希望首次创建空库，启动前将 .env.example 复制为 .env 并设置 SEED_DEMO=0。首次启动已配置神经向量模型时也会建立空库。
2. 点击「广州出差住宿标准是多少？」。原文应包含每人每晚最高 600 元。点击引用核对高亮的句子、位置和版本，下载原件复核。在同一对话追问「那其他城市呢？」，应找到 400 元。
3. 新建对话问「年假有多少天？」。示例只说明申请提前量，没有年假额度，应提示依据不足。再问「年假需要提前几天申请？」应找到 3 个工作日。
4. 在左上角下拉菜单新建知识库，上传你自己的 PDF、DOCX、TXT 或 Markdown。切换到「检索调试」，分别观察关键词、向量、混合三种召回方式重排后的命中片段。
5. 在两个库上传同名、内容不同的文件，分别提问。在文档管理页用循环箭头替换文件，再用垃圾桶删除。替换、删除会同步移除引用该文件的完整会话，确认框会列出会话数量。需要保留历史时先做备份。刷新页面验证结果。

## 2. 三种问答方式

| 方式 | 配置 | 得到的结果 |
|---|---|---|
| 离线摘录，默认 | 无 | 本地训练轻量 LSA，结合词法检索和规则重排，返回最多三条原文。无需加载大模型 |
| 模型选句 | CHAT_MODEL 已配置，ANSWER_STYLE=quote | LLM 从候选中选句，服务端验证编号和原句，再从库中取回文字 |
| 模型归纳 | CHAT_MODEL 已配置，ANSWER_STYLE=summary | 每条归纳绑定一个原文片段。额外检查数字和文字覆盖。仍须人工确认否定、特例和适用范围 |

Embedding、Rerank、聊天服务可分别启用。本项目提供 HTTP 客户端，不打包推理服务器或模型权重。以下示例假设本机已有兼容服务，示例模型名要替换为服务实际提供的 ID。对于 16 GB 内存的机器，建议先验证默认模式，再单独加小型中文向量模型，最后视剩余内存试用量化对话模型。

将根目录的 .env.example 复制为 .env，填入已部署的服务地址和模型 ID。下面给出配置格式。

```dotenv
EMBED_BASE=http://127.0.0.1:11434/v1
EMBED_MODEL=bge-m3
CHAT_BASE=http://127.0.0.1:11434/v1
CHAT_MODEL=qwen2.5:3b
ANSWER_STYLE=quote
SEMANTIC_MIN=0.72
RERANK_URL=
RERANK_MODEL=
```

如需鉴权，分别填写 EMBED_KEY、CHAT_KEY、RERANK_KEY。修改后重启。更换向量模型或地址后，进入各知识库的「文档管理 → 重建索引」。不应混用新旧向量。更换同名模型权重时也请手动重建。重建复用已解析的文本和分块，修改解析或分块代码后须重新上传替换文件。

- 向量接口使用 `POST {EMBED_BASE}/embeddings`，请求体包含 model 和字符串数组 input。响应 data 数组中每一项包含 index、embedding。每批最多 16 段，按 index 还原顺序，检查维数、非零范数和有限值。
- 对话接口使用 `POST {CHAT_BASE}/chat/completions`，请求体包含 model、messages、temperature、max_tokens。读取 choices[0].message.content，要求模型直接返回 JSON 对象，例如 `{"items":[{"id":1,"quote":"逐字复制的证据","answer":""}]}`。代码围栏、错误编号或改动引文会触发回退。
- 可选模型重排接收完整的 RERANK_URL，如 `http://127.0.0.1:8082/rerank`。请求体包含 model、query、documents、top_n。响应格式为 `{"results":[{"index":0,"relevance_score":0.91}]}`，须为所有候选返回一条结果，index 从 0 开始。适合接入本地跨编码器服务，例如部署 BGE reranker 并适配上述协议。
- 服务只接受回环 IP 形式的模型地址，关闭环境代理和重定向。不要填写外部域名或 localhost。应用无法控制本机模型进程的日志、转发或联网行为。涉及私密资料时需自行确保推理进程只在本地处理。
- 每次模型 HTTP 请求超时设置为 90 秒。向量化失败会中止写入并回滚。查询向量失败可暂用关键词调试。重排失败回退到规则。对话模型输出无效时回退到原文并展示提示；明确返回空数组时保留拒答。

## 3. 技术架构

```mermaid
flowchart TD
    UI["Vue 3 单页应用"] --> API["FastAPI 同源接口"]
    API --> In["文件解析与分块"]
    In --> E["库内 LSA 或本机 Embedding API"]
    E --> DB[("SQLite + sqlite-vec")]
    API --> Q["会话校验与追问补全"]
    Q --> V["向量余弦检索"]
    Q --> K["库内 BM25"]
    DB --> V
    DB --> K
    V --> F["RRF 融合与重排"]
    K --> F
    F --> P["上下文扩展与证据过滤"]
    P --> A["原文摘录或本机 LLM"]
    A --> G["引文校验与版本复核"]
    G --> DB
    G --> UI
```

### 存储与隔离

全部持久化状态位于 data/ink.db，SQLite 使用 WAL。一个进程即可运行。表结构和级联约束位于 app/store.py。

| 表 | 含义及关键字段 |
|---|---|
| kb | 知识库 ID、名称、修订号 rev、模型签名、维度、库内训练参数 |
| docs | 归属库、文档 ID、库内唯一文件名、原件 BLOB、版本和解析警告 |
| units | 归属文档、页或章节定位、规范化原文 |
| chunks | 归属原文单元、起止字符偏移、float32 向量 |
| chats / turns | 归属库、会话 ID、问题、证据及回答快照 |
| used | 会话引用的文档，用于替换和删除时清理过期会话 |

每条关系通过知识库 ID 和对象 ID 联合约束。先限定库再做召回，BM25 的词频和本地 LSA 参数也按库计算。一次问答读取一致快照。返回前开启写事务复查索引修订号和聊天最后一轮 ID。问答期间发生文档更新或并发追问时返回 409，避免保存失效结果。

导入、替换、删除和重建都在事务中完成。重复文件名返回 409，需要显式指定替换目标。默认模型在库变更时重新拟合，模型 API 模式可在签名未变时只向量化新增分块。多文件导入按文件逐个提交，单个失败不撤销其他成功文件。

### 解析与定位

| 格式 | 读取方式 | 引用定位与边界 |
|---|---|---|
| PDF | pypdf 提取文本层 | 从 1 开始的 PDF 物理页码。空页有提示，整份无文本时拒绝导入 |
| DOCX | python-docx 按正文次序提取段落和表格 | 标题段划分章节，标注正文块范围。表格用竖线串联单元格。没有稳定页码 |
| TXT | UTF-8、带 BOM 的 UTF-16 或 GB18030 | 原文件行范围，抽取文本内精确字符偏移 |
| Markdown | 保留源文本，按 ATX 标题分段 | 标题和行范围，代码围栏中的标题样式可能误分段 |

每个单元内以 420 字符为上限，优先在后半段的句末或换行断开，重叠 75 字符。查询阶段在同一单元向两侧各扩展最多 160 字符。长句最多取 320 字符的连续片段。API 的 a、b 为规范化单元的 Unicode 字符偏移，左闭右开，从 0 开始。界面显示从 1 开始的字符位置，可展开前后各 1800 字符，并下载对应版本的原件。复杂双栏 PDF、跨页表格、DOCX 文本框、脚注及图片内文字需要额外核对。当前没有 OCR。

### 召回、重排和拒答

1. **向量模型**。默认将中文二元词组、单字辅助特征和英文词项映射至 2048 个特征桶，以当前库的 TF-IDF 矩阵做随机化截断 SVD，最多保留 64 个潜在维度。拼接归一化词项向量与 0.7 倍潜在向量后再归一化。小库仍可区分专有词，但同义改写能力有限。可独立切换至神经向量 API。
2. **双路候选**。SQLite 存储向量，优先用 sqlite-vec 的 vec_distance_cosine 精确扫描当前库。扩展加载失败时回退到 NumPy 点积。关键词通道使用中文二元词组、英文词、编号、有限同义词表以及 BM25，参数 k1=1.5、b=0.75。每路取前 24 个正分候选，按各路排名累加 1/(40+rank)，最多保留 32 个。单独选择一种通道时，调试页仍会进行后续重排，未使用的通道分数显示为零。
3. **重排**。规则分综合本轮词项覆盖率、补全问题覆盖率、最长共同子串、余弦值和融合分。配置模型重排时按 55% 规则分、45% 模型名次衰减分融合。按文本和区间重叠去重，最多保留 6 块。页面显示的是排序分值，不能解释为正确概率。
4. **多轮上下文**。自动识别部分中文追问，以上一次主题问题的前 160 字补全检索，参考上一轮出处，优先保证本轮新条件命中。允许手动选择「承接上文」或「独立提问」。模型最多接收最近三个问题，历史回答不作为事实证据。长链指代、连续换主题或跨页依赖仍可能漏掉条件。
5. **证据筛选**。对本轮词项覆盖、数字、混合字母数字编号和部分常见属性做检查。中文地名与业务词规则有限，配置神经模型后，高于 SEMANTIC_MIN 的相似度可放宽部分词法限制。这个阈值需要按实际语料校准。最多选 8 条原文候选，每条附带前后各 110 字供模型理解。
6. **逐条引用**。模型只能返回候选编号和逐字原文。服务端核验编号与原文，再用数据库中的文件名、版本和偏移构建引用。前端打开原文时再校验一次。无候选时直接拒答。来自多份文档的回答会提示检查冲突，不自动判定哪版生效。即使引文逐字真实，仍可能答非所问。归纳模式的数字和词项检查也不能证明语义蕴含。

## 4. API 与代码

所有路径相对于 http://127.0.0.1:8765 。完整 OpenAPI 描述可从 [openapi.json](http://127.0.0.1:8765/openapi.json) 获取。没有依赖外部 CDN 的交互文档页面。下表以 K 指代 `/api/kb/{kid}`。

| 方法 | 路径 | 用法 |
|---|---|---|
| GET | /api/status | 获取实际运行模式 |
| GET / POST | /api/kb | 列表或创建，提交 name |
| PATCH / DELETE | K | 修改名称或删除整个知识库 |
| GET / POST | K/docs | 列表或上传。multipart 字段 file，可选查询参数 replace=原文档ID |
| DELETE | K/docs/{did} | 级联删除原件、索引及关联会话 |
| GET | K/docs/{did}/original?v=1 | 下载指定版本原件 |
| GET | K/docs/{did}/units/{uid}?v=1&a=0&b=6 | 核对指定范围原文 |
| POST | K/reindex | 重算向量并更新库修订号 |
| POST | K/search | question 和 mode，支持 keyword、vector、hybrid |
| POST | K/ask | question，可选 cid、follow。follow 为 null 自动、true 承接、false 独立 |
| GET | K/chats | 列出当前库会话 |
| GET / DELETE | K/chats/{cid} | 查询历史或删除会话 |

首次提问省略 cid，下一轮传入上次返回的 cid。下面的代码使用正在运行的本机服务，并会在第一个知识库创建一条真实会话。

```python
import httpx
with httpx.Client(base_url="http://127.0.0.1:8765", trust_env=False, timeout=180) as c:
    kid = c.get("/api/kb").json()[0]["id"]
    path = f"/api/kb/{kid}/ask"
    first = c.post(path, json={"question": "广州住宿标准是多少？"})
    first.raise_for_status()
    print(first.json()["items"])
    second = c.post(path, json={"question": "那其他城市呢？", "cid": first.json()["cid"]})
    second.raise_for_status()
    print(second.json())
```

| 代码 | 维护范围 |
|---|---|
| run.py、start.bat、start.sh | 启动与依赖安装 |
| app/main.py | API、会话并发校验和前端托管 |
| app/parse.py | 格式解析、原文单元、切分 |
| app/store.py | SQLite 表和事务、扩展加载、索引生命周期 |
| app/models.py | 本地 LSA、词法分析、本机 HTTP 协议适配 |
| app/search.py | BM25、余弦、RRF、重排、生成和验证 |
| web/src | Vue 3、JavaScript、CSS 和本地 SVG 插图 |
| web/dist | 已构建的静态资源 |
| tests/test_system.py、evaluate.py | 回归测试和示例集评测 |

二次开发前端可在 web 目录运行 `npm install --no-package-lock` 和 `npm run dev`，先保持后端运行。修改后执行 `npm run build`，重新打开服务页面。项目不含 node_modules 或 package-lock.json。

## 5. 测试与检索评估

在项目根目录使用虚拟环境中的 Python 执行以下命令。Windows 可将 python 换成 `.\.venv\Scripts\python.exe`，Linux/macOS 可换成 `.venv/bin/python`。

```bash
python -m pip install -r requirements-dev.txt
python -m pytest -q
python evaluate.py
```

测试和评估使用临时数据库。交付前在 Linux、Python 3.12 的全新虚拟环境中完成 22 项测试，覆盖四格式解析、引用回读、追问、相似型号、跨库读写隔离、替换回滚、删除、并发修订和模型输出校验。用本机 HTTP 模拟服务检查了 Embedding、Rerank 和对话协议。真实模型权重、Windows 启动脚本和 macOS 尚未实机验证。Chromium 验证了桌面与手机布局、提问、追问、原文高亮、新建库、上传、检索及删除库。

| 仅针对内置示例的实测 | 结果 |
|---|---|
| 关键词、向量、混合三种方式各自的 Hit@1 | 12/12 |
| 各方式 Hit@3、MRR@6 | 12/12、1.000 |
| 回答包含目标文件与预期字串 | 12/12 |
| 无依据问题拒答 | 6/6 |

这 3 份文档共 6 块，含参与开发调试的样例，不能外推到实际资料。评测关注目标字串和出处，未测量完整回答的事实正确率。正式使用建议用自己的语料建立至少一组独立的保留测试集，覆盖同名章节、过期条款、表格、同义改写、短追问、无答案、数字和例外情况。逐条标注文档版本、页码、支持句和应否拒答，分别统计检索命中率、错误引用率、错误作答率、过度拒答率和 P95 延迟。固定测试集比较三种检索方式及模型重排，再调整阈值。

## 6. 运行边界和扩展

- **本机单用户**。只监听 127.0.0.1，同源页面访问。库之间有逻辑隔离。没有账号、权限体系或数据库加密，同一电脑上能访问该端口的人可以操作全部库。请勿对公网或局域网直接开放。只导入可信文件，解析任务没有进程级沙箱。
- **容量**。单文件 16 MiB、PDF 500 页、DOCX 解压总量 64 MiB、单文件提取 60 万字符、每库 3000 块。同步索引占用写事务，关键词和向量都按库扫描。达到上限前也可能出现明显延迟。大规模部署可改用任务队列、影子索引切换、倒排索引和具备租户过滤的向量检索服务。
- **备份**。正常停止服务，完整复制 data 目录并妥善保护。恢复前先备份旧目录，停机恢复整套文件后启动。删除为逻辑层面的数据库删除，备份、WAL 或磁盘空闲空间仍可能保留历史数据。配置文件中的密钥应单独保管。
- **进一步减少误答**。按来源维护生效时间和文件权威等级。加入版面解析、OCR、跨页表格和父子块检索。高风险问题保留选句模式，并增加逐条语义蕴含核验与人工审核。若升级到团队使用，先补用户身份、库级 ACL、审计及备份恢复演练，再引入网络访问。
