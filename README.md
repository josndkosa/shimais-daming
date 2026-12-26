# 史脉·大明（`shimais-daming`）

零前端第三方依赖、零构建（No-Build）的明史多页交互研读站点：核心问题为「一个把权力抓得最紧的王朝，为什么最后失控了？」。站点支持纯静态离线运行（时间线、决策、亲历长剧本、人物与制度卡、白话明史、关系全图、史料检索、正式小测、错题再测、研读画像、离线同步码、离线 Canvas 研读笺），也可按需接入 FastAPI 或 Deno Sites Functions 双形态 AI 后端（人物对话 + 动态出题审题）。

## 核心特性

- **零构建多页前端**：原生 HTML / CSS / JS，无 `package.json`、无打包工具、无前端运行时 npm 依赖，直接由任意静态文件服务器托管 `frontend/`。
- **史料与证据闭环**：以 `backend/data/*.json` 为唯一史料与人设源头（6 位人物共 48 条材料），导出静态 `frontend/materials.json` 供离线检索、首页每日一史料与对话引用校验；支持跨页 5 条个人研读线索取证与个人判断笺注（≤200 字）。
- **双形态同构 AI 后端**：提供 Python FastAPI（`backend/`）与 Deno Sites Functions（`frontend/function/`）两套等价实现，共用三端点契约、检索公式与错误口径，并由 1,032 组 BM25 跨语言对拍持续锁定一致性。
- **无账号本地存储与隐私脱敏**：学习进度与对话记忆仅存于浏览器 `localStorage`（两个隔离 key）；支持 `SMDM1:` 同步码跨设备备份（剥离 `history` 聊天正文）与纯本地 Canvas「研读笺」PNG 导出（同时剥离 `history` 与 `lastTopics`）。

## 12 个生产页面与模块速览

所有 12 个生产 HTML 页面目前均在 `<head>` 中默认配置 `<meta name="api-base" content="/functions/v1/app" />`。除 `browser-tests.html`（本地隔离回归页，发布时排除）外，生产页面如下：

| HTML 文件 | `body[data-page]` | 页面职责与核心特性 | 脚本加载顺序 | 调用 AI 后端 | 读取 `materials.json` |
| --- | --- | --- | --- | --- | --- |
| [frontend/index.html](frontend/index.html) | `index` | 首页：全幅轮播、每日一史料（按北京时间确定性轮换，只读）、进行中研读线索续读入口与六模块导览 | `data.js` → `app.js` | 否 | 是 |
| [frontend/timeline.html](frontend/timeline.html) | `timeline` | 时间线（1368–1644，23 个事件）、疆域六态示意地图联动与随动上下文条 | `data.js` → `territory-map.js` → `app.js` | 否 | 否 |
| [frontend/decisions.html](frontend/decisions.html) | `decision` | 决策模式（3 个历史关口，`d1380` / `d1449` / `d1581`，支持 `#id` 锚点定位） | `data.js` → `app.js` | 否 | 否 |
| [frontend/cards.html](frontend/cards.html) | `cards` | 人物与制度卡（6 位人物 + 4 项制度），记录已浏览卡片 `cards.viewed` 与白话明史入口横幅 | `data.js` → `app.js` | 否 | 否 |
| [frontend/chapter.html](frontend/chapter.html) | `chapter` | 白话明史长文阅读（8 篇，支持 `?ch=<id>` 与折叠史料条） | `data.js` → `app.js` | 否 | 否 |
| [frontend/relations.html](frontend/relations.html) | `relations` | 帝王·首辅·统兵重臣关系全图（17 位帝王 / 20 位首辅 / 16 位重臣与客卿），含「权力怎么流转」导读区 | `data.js` → `app.js` → `power-flow.js` | 否 | 否 |
| [frontend/search.html](frontend/search.html) | `search` | 站内全量检索（107 条 `SEARCH_INDEX` + 48 条 `materials.json` 材料），支持 `?source=<id>` 详情与跳转对话追问 | `data.js` → `app.js` | 否 | 是 |
| [frontend/qinli.html](frontend/qinli.html) | `qinli` | 亲历·长剧本列表与结局图鉴（6 部可玩剧本，共 20 个结局） | `data.js` → `app.js` | 否 | 否 |
| [frontend/qinli-play.html](frontend/qinli-play.html) | `qinli-play` | 亲历·独立播放页（**无全站顶栏**，`--nav-h: 0px; padding-top: 0`），通过 `?story=<id>` 进入 | `data.js` → `app.js` | 否 | 否 |
| [frontend/chat.html](frontend/chat.html) | `chat` | 人物对话（6 位人物，每轮上限 10 轮），支持 `?figure=` 与 `?source=` 只读引用条（离线自动回退剧本） | `data.js` → `app.js` | 是（`POST /api/chat`） | 是（仅 `?source=`） |
| [frontend/quiz.html](frontend/quiz.html) | `quiz` | 小测：正式 10 题、AI 动态练习（不写进度）、一条鞭法专题（2 题）与错题再测（`?mode=wrong`） | `data.js` → `app.js` | 是（仅 AI 练习：`POST /api/quiz/practice`） | 否 |
| [frontend/profile.html](frontend/profile.html) | `profile` | 研读画像：继续阅读、5 条研读线索与 200 字判断、足迹统计、待补错题、旧友档位、离线研读笺 PNG 与 `SMDM1:` 同步码 | `data.js` → `app.js` | 否 | 否 |

> 注：`decisions.html` 的 `body[data-page]` 为单数 `"decision"`（与 `data.js` 模块 ID 对齐）；`frontend/browser-tests.html` 为隔离沙箱回归页，仅用于本地/无头验收，不应随静态站点对外发布。

## 三分钟本地启动与部署模式速查

### 1. 纯静态前端本地预览

```bash
python3 -m http.server 5500 --bind 127.0.0.1 --directory frontend
```

浏览器打开 `http://127.0.0.1:5500`。由于 12 个生产 HTML 默认带 `content="/functions/v1/app"`，本地纯静态服务没有 `/functions/v1/app` 代理时，聊天会自动回退离线剧本、AI 练习按钮禁用，其余全部离线研读功能立即可用。

### 2. FastAPI 后端本地启动

详见 [backend/README.md](backend/README.md)。最短步骤：

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate   # Windows: .venv/Scripts/activate
pip install -r requirements.txt
cp .env.example .env                                 # 填入 DEEPSEEK_API_KEY
uvicorn main:app --host 127.0.0.1 --port 8000
```

如需在本地前端联调 FastAPI 后端，将对应 HTML（如 `chat.html`、`quiz.html`）的 `meta[name="api-base"]` 临时改为 `http://localhost:8000` 或移除该 meta（本机访问默认回退 `http://localhost:8000`；请勿提交临时改动）。

### 3. `meta[name="api-base"]` 取值说明

| 配置值 | 适用形态 | 运行时 `CHAT_API_BASE` 解析结果 |
| --- | --- | --- |
| `"/functions/v1/app"`（当前 HTML 默认） | Sites Functions 同源网关托管 | `location.origin + "/functions/v1/app"`（拒绝 HTTPS→HTTP 降级） |
| `"same-origin"` | 同源反向代理 `/api/*` | `location.origin` |
| `"https://api.example.com"` | 跨域独立 FastAPI（如 Render） | 去掉末尾 `/` 的显式 HTTPS 基地址（需后端配置 `CORS_ORIGINS`） |
| `"offline"` | 强制离线（含本机预览） | `null`（关闭在线 AI） |
| 未配置 / 留空 | 本地默认直连 / 线上安全降级 | `localhost` / `127.0.0.1` / `[::1]` 回退 `http://localhost:8000`；其余域名回退 `null` |

## 高频维护最短命令表

### 修改史料或人设（`backend/data/*.json`）后

```bash
python3 backend/export_materials.py          # 生成 frontend/materials.json
python3 backend/export_materials.py --check  # 校验静态导出一致性
node tests/br/gen-bundle.mjs                 # 重新生成 frontend/function/data_bundle.js（及 consts.js）
node tests/br/compare.mjs                    # 校验导出一致与 BM25 1,032 例跨语言对拍
```

### 修改后端提示词规则或 BM25 同义词（`backend/main.py`、`backend/retriever.py`）后

```bash
python3 tests/br/extract-consts.py           # 从 Python 后端提取常量到 tests/br/consts.json
node tests/br/gen-bundle.mjs                 # 重新生成 frontend/function/consts.js（及 data_bundle.js）
node tests/br/compare.mjs                    # 跑通双后端契约与 BM25 对拍
```

> 防坑提醒：切勿手改 `frontend/materials.json`、`frontend/function/data_bundle.js`、`frontend/function/consts.js`；也不要误改 `frontend/function/data/*.json`（运行时云函数仅读取 `data_bundle.js`）。

### 本地全套测试门禁清单

```bash
node --test frontend/content.test.cjs        # CI: frontend（79 项内容/契约/样式单测）
(cd backend && python3 -m pytest -q)         # CI: backend（backend/test_api.py，需安装 pytest/httpx 等依赖）
node tests/br/compare.mjs                    # CI: compare（38 项双后端对拍 + 1,032 例 BM25）

# 浏览器回归（先另起 4173 静态服务，Linux 传入 CHROME_PATH）
python3 -m http.server 4173 --bind 127.0.0.1 --directory frontend
CHROME_PATH=/usr/bin/google-chrome node tests/dbg-bt.js
```

## 仓库文档导航

- [ARCHITECTURE.md](ARCHITECTURE.md)：全栈分层架构、SSOT 派生同步链、存储/隐私边界、双后端对齐与 ADR 决策手册
- [frontend/README.md](frontend/README.md)：前端运行、AI 服务配置与离线测试说明
- [backend/README.md](backend/README.md)：FastAPI 接口规范、错误码、Render 部署与可信代理边界
- [tests/README.md](tests/README.md)：CDP 无头浏览器回归工具箱与历史脚本区分说明
- 历史工程记录：
  - [BM-0-探针记录.md](BM-0-探针记录.md)
  - [BP-探针记录.md](BP-探针记录.md)
  - [BR-探针记录.md](BR-探针记录.md)
  - [BR-对拍记录.md](BR-对拍记录.md)
  - [BS-发布与真验记录.md](BS-发布与真验记录.md)
  - [BT-加固记录.md](BT-加固记录.md)
  - [BV-研读线索实施记录.md](BV-研读线索实施记录.md)
