# 史脉·大明 架构与依赖边界手册（`ARCHITECTURE.md`）

本文基于仓库真实源码梳理《史脉·大明》的全栈拓扑、单一事实源（SSOT）派生链、前端分层契约、浏览器存储与隐私脱敏边界、双后端同构对齐机制及测试门禁架构。根目录速览见 [README.md](README.md)。

---

## 1. 全栈系统拓扑与外部依赖清单

### 1.1 系统拓扑

```mermaid
flowchart LR
  subgraph Browser["浏览器多页前端 (No-Build)"]
    Pages["12 个生产 HTML 页面"]
    Data["frontend/data.js (SITE_DATA / SEARCH_INDEX)"]
    App["frontend/app.js (共享外壳与页面分发)"]
    Mat["frontend/materials.json (48 条静态材料)"]
    LS["localStorage (progress:v1 / chatmem:v1)"]
  end

  Router{"meta api-base 路由决策"}
  Offline["离线降级 (人物剧本 / 固定题库)"]
  FastAPI["Python FastAPI (backend/main.py)"]
  DenoFn["Deno Sites Functions (frontend/function/index.ts)"]
  DeepSeek["DeepSeek Chat API (deepseek-chat)"]

  Pages --> Data
  Pages --> App
  App --> LS
  App -->|"fetch 静态材料"| Mat
  App --> Router
  Router -->|"null (offline / 降级)"| Offline
  Router -->|"http://localhost:8000 或显式 HTTPS URL"| FastAPI
  Router -->|"/functions/v1/app 或 same-origin"| DenoFn
  FastAPI -->|"httpx 直连 (trust_env=False)"| DeepSeek
  DenoFn -->|"原生 fetch"| DeepSeek
```

### 1.2 外部依赖边界

| 运行面 | 运行时外部依赖 | 构建/打包工具 | 说明 |
| --- | --- | --- | --- |
| 浏览器前端（`frontend/`） | **0** | **0** | 原生 HTML/CSS/ES2020+，无 `package.json`、无 CDN 字体/图片、Canvas 分享卡零外部资源 |
| Deno 云函数（`frontend/function/`） | **0** | **0** | 纯标准 Web API（`Request`/`Response`/`ReadableStream`/`TextDecoder`）与自研 `bm25.js`，`Deno.serve` 直接运行 |
| Python 后端（`backend/`） | 5 个运行时包 | 无 | 见 [backend/requirements.txt](backend/requirements.txt) |
| CI 测试环境（`.github/workflows/ci.yml`） | Node 20 + Python 3.11 + `pytest` | 无 | `frontend` 与 `compare` 零安装；`backend` 安装运行时包及 `pytest` |

[backend/requirements.txt](backend/requirements.txt) 中的 5 个运行时依赖：

1. `fastapi>=0.115,<1`：HTTP 路由、ASGI 中间件挂载、Pydantic 入站校验与统一异常处理。
2. `uvicorn>=0.30,<1`：ASGI 服务器，生产部署通过 `--proxy-headers` 与 `--forwarded-allow-ips` 管理可信代理边界。
3. `httpx>=0.27,<1`：异步流式调用 DeepSeek API（`trust_env=False` 忽略宿主机代理环境变量）。
4. `rank-bm25>=0.2.2,<0.3`：`BM25Okapi` 检索打分实现，用于人物对话 top-3 史料召回。
5. `python-dotenv>=1,<2`：本地开发自动加载 `backend/.env`（进程环境变量优先级更高）。

CI 测试额外依赖：`pytest`（`.github/workflows/ci.yml` 第 27 行）。

### 1.3 `CHAT_API_BASE` 解析优先级与安全约束

[frontend/app.js](frontend/app.js) 顶部读取 `document.querySelector('meta[name="api-base"]')?.content.trim()`，按以下严格顺序解析：

1. **`"offline"`**：返回 `null`，强制关闭在线 AI（即使本机预览也不发请求）。
2. **`"same-origin"`**：返回 `location.origin`，请求同源 `/api/*`。
3. **非空字符串**（目前 12 个生产 HTML 均默认配置 `"/functions/v1/app"`）：
   - 使用 `new URL(apiSetting, location.href)` 解析（相对路径与显式绝对 URL 均支持）。
   - 安全拒绝条件（任一命中即返回 `null` 降级离线）：协议非 `http:`/`https:`、URL 含 `username`/`password`、或**当前页面为 `https:` 而目标后端为 `http:`**。
   - 合法时移除末尾 `/` 返回。
4. **未配置 / 留空**：当 `location.hostname` 为 `localhost`、`127.0.0.1` 或 `[::1]` 时回退 `'http://localhost:8000'`；非本机访问一律返回 `null`（不会误请求访客本机）。

---

## 2. 单一事实源（SSOT）与派生同步链

全仓共有 3 条数据源链条，**严禁直接手改派生文件**。

```mermaid
flowchart LR
  subgraph S1["链 1：史料与人设单源"]
    BData["backend/data/*.json (6 人物 + personas.json)"]
    Exp["backend/export_materials.py"]
    FMat["frontend/materials.json (48 条材料)"]
    GenB["tests/br/gen-bundle.mjs"]
    Bundle["frontend/function/data_bundle.js (DATA_TEXT)"]
    FuncCopy["frontend/function/data/*.json (静态副本, 运行时不读)"]
  end

  subgraph S2["链 2：AI 规则与同义词单源"]
    PySrc["backend/main.py + backend/retriever.py"]
    Ext["tests/br/extract-consts.py"]
    CJson["tests/br/consts.json"]
    FConst["frontend/function/consts.js"]
  end

  subgraph S3["链 3：站点内容与几何单源"]
    DataJs["frontend/data.js (SITE_DATA / SEARCH_INDEX)"]
    TerrJs["frontend/territory-map.js (TERRITORY_GEOMETRY)"]
  end

  BData --> Exp --> FMat
  BData --> GenB --> Bundle
  BData -. "手工静态副本" .-> FuncCopy
  PySrc --> Ext --> CJson --> GenB --> FConst

  FMat --> FE["index / search / chat 页面"]
  Bundle --> FnMat["frontend/function/materials.js"]
  FConst --> FnApi["frontend/function/api.js + bm25.js"]
  DataJs --> AppJs["frontend/app.js"]
  TerrJs --> AppJs
```

### 派生链与校验门禁总表

| 链条 | 源头（SSOT） | 生成脚本 | 派生产物 | 运行时消费方 | 校验门禁 |
| --- | --- | --- | --- | --- | --- |
| 1A. 静态史料 | `backend/data/*.json`（6 人物，不含 `personas.json`） | `python3 backend/export_materials.py` | [frontend/materials.json](frontend/materials.json)（48 条） | `index.html`（每日一史料）、`search.html`（检索与详情）、`chat.html?source=`（引用校验） | `python3 backend/export_materials.py --check`、`tests/br/compare.mjs` |
| 1B. 云函数史料与人设 | `backend/data/*.json`（6 人物 + `personas.json`） | `node tests/br/gen-bundle.mjs` | [frontend/function/data_bundle.js](frontend/function/data_bundle.js)（导出 `DATA_TEXT`） | [frontend/function/materials.js](frontend/function/materials.js) → `api.js` / `bm25.js` | `tests/br/compare.mjs`（含 1,032 例 BM25 对拍） |
| 2. 提示词与同义词 | [backend/main.py](backend/main.py) + [backend/retriever.py](backend/retriever.py) | `python3 tests/br/extract-consts.py` → `node tests/br/gen-bundle.mjs` | [tests/br/consts.json](tests/br/consts.json) → [frontend/function/consts.js](frontend/function/consts.js) | [frontend/function/api.js](frontend/function/api.js)、[frontend/function/bm25.js](frontend/function/bm25.js) | `tests/br/compare.mjs` |
| 3. 站点内容与疆域 | [frontend/data.js](frontend/data.js)、[frontend/territory-map.js](frontend/territory-map.js) | 无（直接维护） | 全局 `SITE_DATA`、`SEARCH_INDEX`（107 条）、`TERRITORY_GEOMETRY` | [frontend/app.js](frontend/app.js) | `node --test frontend/content.test.cjs` |

`frontend/function/consts.js` 同步的 8 个常量：`GENERAL_RULES`、`CHECK_RULES`、`PRACTICE_RULES`、`REVIEW_RULES`、`MEMORY_TIERS`、`FIGURES`、`SYNONYMS`、`FOLLOWUPS`。

> **重点防坑**：仓库中虽存在 `frontend/function/data/*.json`（当前与 `backend/data/*.json` 内容一致），但运行时 [frontend/function/materials.js](frontend/function/materials.js) **仅从 `./data_bundle.js` 导入 `DATA_TEXT`**，全仓没有任何代码文件读取 `frontend/function/data/`。修改史料或人设时务必改 `backend/data/*.json` 并重跑同步脚本，切勿只改静态副本或派生 JS。

---

## 3. 前端内部分层与脚本/样式契约

### 3.1 HTML 脚本加载顺序硬契约

前端脚本依赖全局作用域变量与挂载后 DOM，**严禁颠倒加载顺序**：

- **常规 10 页**（`index` / `decisions` / `cards` / `chapter` / `search` / `qinli` / `qinli-play` / `chat` / `quiz` / `profile`）：
  `data.js` → `app.js`
- **[frontend/timeline.html](frontend/timeline.html)**：
  `data.js` → `territory-map.js`（先注入全局 `TERRITORY_GEOMETRY`）→ `app.js`（`renderTerritory()` 依赖该全局变量）
- **[frontend/relations.html](frontend/relations.html)**：
  `data.js` → `app.js`（先渲染 `.rl-wrap` 三泳道图）→ `power-flow.js`（查找 `.rl-wrap` 并在其前插入「权力怎么流转」导读区）

### 3.2 `frontend/app.js` 内部逻辑四层划分

`frontend/app.js` 为单一 IIFE，按职责自上而下分为四层：

1. **环境与基址初始化层**：读取 `SITE_DATA`、`document.body.dataset.page`、`#app`、`prefers-reduced-motion` 媒体查询，解析 `CHAT_API_BASE`，定义 `chapterById` / `selectedChapter` 等章节辅助函数，动态设置 `document.title` 与兜底 meta description，提供 `el()` 安全建节点工具（文本统一走 `textContent`）。
2. **状态与存储收口层**：
   - `progress:v1`：`isPlainObj` 结构守卫、`loadProgress` / `writeProgress` / `updateProgress`（返回写入成功布尔值）、`readIds`、`decisionState`、`quizState`。
   - 研读同步码：`SYNC_PREFIX = "SMDM1:"`、`SYNC_MAX_BYTES = 32768`、`crc32Hex`、`sanitizeSyncProgress`、`sanitizeSyncChatMem`、`encodeSyncCode` / `decodeSyncCode`（含全字段白名单与控制字符清洗）。
   - `chatmem:v1`：`loadChatMem` / `saveChatMem`、`chatTier`（初见 / 相熟 / 深谈）。
   - 个人研读线索：5 条线索（`yitiaobian` / `tumubao` / `chongzhen` / `feixiang` / `shoufu`）的 `normalizeResearch`、`startResearchThread`、`researchFootprintCount`（计入 `cards.viewed` 与 `chatmem`）、`recordThreadEvidence`、轻量回声提示与完成态 `note`（`RESEARCH_NOTE_MAX = 200` 码点）。
   - 亲历结局图鉴：`qinliEndingsMap`、`recordEnding`、`collectedEndingCount`（20 个结局）。
3. **共享外壳与离线绘制层**：
   - `renderNav`（`qinli-play` 跳过）、`renderPageHead`、`renderFooter`、`initSideScroll`（右侧自定义滚动条，`browser-tests.html` 不挂载）。
   - 纯本地 Canvas 研读笺：`wrapCanvasLines`、`buildShareCardModel`（脱敏装配模型）、`renderShareCardCanvas`（2x DPR，仅使用站内色板与系统字体栈）。
4. **页面渲染分发层**：按 `body[data-page]` 分发到 12 个互不直接引用彼此 DOM 的渲染函数（`renderIndex`、`renderTimeline`、`renderDecisions`、`renderCards`、`renderSearch`、`renderChapter`、`renderQuiz`、`renderProfile`、`renderRelations`、`renderChat`、`renderQinli`、`renderQinliPlay` 及兜底 `renderPlaceholder`）。其中 `qinli-play` 为无顶栏独立播放页，样式中由 `body[data-page="qinli-play"]` 覆盖 `--nav-h: 0px; padding-top: 0;`。

### 3.3 `frontend/styles.css` 维护约束

- **CSS 变量体系**：顶部 `:root` 集中定义主题色（`--site-bg`、`--site-fg`、`--site-accent`、`--site-surface`、`--site-muted`、`--gold`）、线条（`--line`、`--line-strong`）、字体（`--site-font`、`--font-body`）与尺度/节奏（`--site-space`、`--site-type`、`--site-motion`、`--nav-h: 58px`、`--head-h: 88px`、`--dur`）。
- **`@media (prefers-reduced-motion: reduce)` 层叠顺序铁律**：媒体查询本身不提升选择器权重。新增或调整任何减动效规则时，**必须放在对应选择器最后一次基准 `transition:` / `animation:` 声明之后**，且选择器权重不低于基准规则（如 `.dc-result:not([hidden]) .dc-block`）。`frontend/content.test.cjs` 已解析全文件 CSS 块并自动校验关键选择器的偏移量顺序。

---

## 4. 浏览器存储、跨页通信与隐私脱敏边界

### 4.1 两个隔离的 `localStorage` Key

| Key | 写入模块 | 数据结构与关键字段 | 只读/不写入边界 |
| --- | --- | --- | --- |
| `shimais-daming:progress:v1` | 时间线、决策、亲历、卡片、正式小测、错题再测、对话（仅 `chat.started` 与证据）、画像（线索/判断/导入） | `timeline.read`、`decisions.{done,picks}`、`qinli.{done,current}`、`qinliEndings`、`cards.{opened,viewed}`、`quiz.{picks,score,dims}`、`quizWrong`、`chat.started`、`lastRead.{kind,id}`、`research.{activeId,byId[id].{evidence,updatedAt,note}}` | 首页每日一史料、`search.html`（未开启线索时）、AI 练习与专题题练习（仅提交完成时按线索取证）、`profile.html` 研读笺预览均**不写进度** |
| `shimais-daming:chatmem:v1` | `chat.html`、画像同步码导入 | `{ [figureId]: { history, totalRounds, lastTopics, lastVisit } }`；`history` 上限 `30` 条，`lastTopics` 最多 `3` 条、每条经控制字符清洗且最多 `40` 码点 | 写入前均重新 `loadChatMem()` 并仅合并/删除目标人物，避免多标签页互相覆盖 |

### 4.2 异常处理与跨标签页一致性

- **只读/配额满兜底**：`writeProgress()` 与 `saveChatMem()` 捕获异常返回布尔值，`updateProgress()` 透传该布尔值；决策、正式小测、错题再测、研读线索开始/判断保存、同步码导入与对话 `saveMem` / `forgetBtn` 均在失败时明确提示用户，**绝不呈现假保存成功或清空页面已有状态**。
- **跨标签页 `storage` 同步**：时间线、决策、亲历列表与播放页、小测（含可见错题再测视图）、画像、对话页均监听 `window.addEventListener("storage", ...)`，且统一兼容 `e.key === null`（`localStorage.clear()` 派发）；画像页重绘前会通过 `closeShareOverlay` 句柄关闭研读笺弹层并重置瞬时提示状态，避免事件监听与 `blob:` URL 泄漏。

### 4.3 两道隐私脱敏红线

1. **研读同步码（`SMDM1:<base64url>.<crc32>`）**：
   - 注：代码常量为 `SYNC_PREFIX = "SMDM1:"`（[frontend/app.js](frontend/app.js)），上限 `SYNC_MAX_BYTES = 32768`（32 KiB），校验和为 UTF-8 payload 字节的 CRC32 十六进制。
   - 仅导出经白名单过滤的 `progress` 与脱敏 `chatMem` 摘要（仅 `totalRounds` 和经清洗截断的 `lastTopics`），**绝不打包 `history` 聊天对话正文与 `lastVisit`**；导入覆盖已有本地进度前需经 `window.confirm` 二次确认。
2. **研读笺 PNG 分享卡（纯本地 `<canvas>`）**：
   - `buildShareCardModel()` 仅读取研读线索、个人判断与客观统计计数（旧友交谈仅展示人数及最高档位人物名与档位），**同时剥离 `history` 与 `lastTopics`**。
   - 不绘制任何跨域图片或外部字体，不触网、不写入 `localStorage`。

---

## 5. 双后端架构与同构对齐机制（FastAPI vs Deno Sites Functions）

### 5.1 文件与模块映射表

| 职责 | Python FastAPI 端 | Deno Sites Functions 端 |
| --- | --- | --- |
| 入口与运行时绑定 | [backend/main.py](backend/main.py)（`app` + `uvicorn`） | [frontend/function/index.ts](frontend/function/index.ts)（`Deno.serve`） |
| 路由、校验、限流、上游调用与审题 | [backend/main.py](backend/main.py) | [frontend/function/api.js](frontend/function/api.js) |
| BM25 检索与同义词查询扩展 | [backend/retriever.py](backend/retriever.py)（`rank_bm25.BM25Okapi`） | [frontend/function/bm25.js](frontend/function/bm25.js)（等式移植） |
| 史料校验、加载与 canonical 导出 | [backend/export_materials.py](backend/export_materials.py) | [frontend/function/materials.js](frontend/function/materials.js) |
| 史料与人设数据载体 | `backend/data/*.json` | [frontend/function/data_bundle.js](frontend/function/data_bundle.js)（派生生成） |
| 提示词规则、档位、人物表与同义词 | `main.py` + `retriever.py` | [frontend/function/consts.js](frontend/function/consts.js)（派生生成） |

### 5.2 严格对齐的协议与安全边界

- **三端点契约**：
  - `GET /api/health` → `{"status":"ok","figures":[...]}`
  - `POST /api/chat` → `{"reply":"...","note":"史官注：..."|null}`
  - `POST /api/quiz/practice` → `{"questions":[...]}`（恰好 10 题，维度 4/3/3，`source` 由服务端从资料库回填）
  - 云函数额外兼容网关前缀改写（剥离 `/functions/v1/<name>` 或任意非 `/api/` 首段前缀）以及 `?action=health|chat|practice`。
- **请求体与上游流安全**：
  - 入站请求体按真实流式字节累计设 **128 KiB** 上限（不信任 `Content-Length`，覆盖分块传输），超限返回 `413 request_too_large`。
  - 两端均采用严格 UTF-8 解码（Python `.decode("utf-8")` / Deno `new TextDecoder("utf-8", { fatal: true })`）。
  - 上游调用超时 `30s`、响应体上限 `1 MiB`；Deno 端在非 200 响应抛错前主动执行 `await resp.body?.cancel().catch(() => {})` 防止连接泄漏。
- **两阶段模型调用**：
  - 人物对话：主回复（`temperature=0.7`, `max_tokens=512`）→ 史官校验（`temperature=0.0`, `max_tokens=128`, 允许空串代表无注）。
  - 练习出题：生成 10 题（`temperature=0.7`, `max_tokens=4096`）→ 带真实引用材料审题（`temperature=0.0`, `max_tokens=1024`）；仅 JSON/校验失败允许最多重试 1 次（共 2 轮），网络/上游异常直接失败返回。
- **单进程滑动窗口限流与真实 IP 信任边界**：
  - `/api/chat`：同一 IP 每小时 **30 次**；`/api/quiz/practice`：同一 IP 每小时 **6 次**（与聊天独立，失败与取消均计数不退款）。
  - `429 rate_limited` 同时返回 JSON 字段 `retry_after` 与响应头 `Retry-After`，两端 CORS 均暴露 `Access-Control-Expose-Headers: Retry-After`（`api.js` 对允许源的 `GET`/`POST`/`OPTIONS` 实际响应统一返回）。
  - 客户端 IP 边界：FastAPI 仅读 `request.client.host`，依赖 Uvicorn `--proxy-headers` 与显式 `FORWARDED_ALLOW_IPS`（禁 `*`）；Deno 端由 `gatewayClientIp` 从右向左遍历 `x-forwarded-for`，跳过内网网段取最右非内网跳防客户端伪造。

---

## 6. 测试门禁架构与 No-Build 物理单文件决策（ADR）

### 6.1 四类现役门禁

| 门禁 | 运行命令 | CI 状态 | 覆盖范围 |
| --- | --- | --- | --- |
| `content.test.cjs` | `node --test frontend/content.test.cjs` | CI Job `frontend` | 79 项：内容 ID 与链接闭环、SHA-256 文案基线、同步码、研读笺脱敏与折行、`isPlainObj`、CSS 减动效层叠顺序与禁用态样式 |
| `backend/test_api.py` | `(cd backend && python3 -m pytest -q)` | CI Job `backend` | 38 项：离线 MockTransport 覆盖三端点校验、413/422/429/502/503/504、两阶段审题、可信代理与导出一致性 |
| `tests/br/compare.mjs` | `node tests/br/compare.mjs` | CI Job `compare` | 38 项：Python ↔ Deno 逐项契约对拍、CORS `Retry-After` 暴露、非 200 流取消、严格 UTF-8 与 **172 查询 × 6 人物 = 1,032 组 BM25 零误差对拍** |
| 浏览器真机/无头回归 | `CHROME_PATH=/usr/bin/google-chrome node tests/dbg-bt.js`（及 `verify-research.js`、`verify56.js`、`verify9.js`） | 本地/验收手动跑 | [frontend/browser-tests.html](frontend/browser-tests.html)（隔离存储与模拟请求，跑出 82 条断言）及页面级双端视口/交互/零报错检查 |

`tests/` 目录下还保留了一批迁移前的历史 `verify*.js`、一次性数据注入脚本（`inject-*.js`、`restructure-*.js` 等），非现役回归门禁，具体区分见 [tests/README.md](tests/README.md)。

### 6.2 架构决策记录（ADR）：保持 No-Build 与 `data.js` + `app.js` 物理单文件

- **背景**：`frontend/data.js` 与 `frontend/app.js` 体积较大，常有“是否拆为多文件 ES Modules 或引入打包工具”的疑问。
- **决策**：在项目当前定版维护期，**继续保持零构建（No-Build）与物理单文件结构**。
- **理由**：
  1. **长期免维护优势**：无需 `node_modules`、锁文件与构建流水线，任意静态托管平台开箱即用，避免几年后构建工具链腐烂。
  2. **现有测试接缝耦合**：`frontend/content.test.cjs` 大量通过 `source.slice(...)` + `vm.runInContext` 直接抽取 `app.js` 内部函数进行无浏览器单测；`frontend/browser-tests.html` 也通过 `fetch` 文本后按序注入 `<script>` 运行隔离回归。贸然拆分会立即击穿这两套核心门禁。
- **未来演进路径**：若后续启动 V2 大版本并确需模块化，应遵循“先重构导出接缝（或引入统一模块入口并迁移 `content.test.cjs` / `browser-tests.html`），确认全部回归绿灯后再拆物理文件”的顺序执行。
