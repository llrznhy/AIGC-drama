# 🎬 Huobao Drama - AI 短剧生成平台

## 公司租户模式（第二阶段，本地验收）

一个租户代表一家公司。平台管理员创建公司并指定已注册用户为公司 owner；公司 owner/admin
可添加已注册成员、移除成员、调整权限及维护公司模型。只有 owner 可以授予或调整 owner 身份，
不能移除或降级最后一位 owner。普通成员共享公司创作项目，可使用公司已配置模型，不能修改模型或看到真实 API Key。
公开注册仅创建普通账号，不创建或开放个人工作空间；未加入公司的用户在等待页面查看加入提示。

平台管理员的全局管理能力不等于任意公司的业务访问能力。其业务查询也受当前公司成员关系限制，
不会跨公司返回项目。平台管理页为 `/platform`，公司成员与切换页为 `/company`。所有用户统一使用原版 `/settings`，
保留快捷配置、手动模板和原有布局，按角色限制操作；`/models` 为兼容跳转地址。
切换公司会刷新当前页，并通知同源其他标签页刷新；浏览器后退恢复缓存页时也重新加载，业务 API 禁止缓存。
禁用用户会删除其所有会话；移除成员会删除其当前公司会话，
每次请求和业务数据库操作也重新校验权限。已接受的后台公司任务独立于发起人的登录会话继续执行。

| 入口或数据 | 归属及权限 |
|---|---|
| dramas、episodes、characters、scenes、props、storyboards | 当前公司成员可共享创作；列表、详情、修改、删除与关联均校验公司 |
| 三张 episode 关联表、两张 storyboard 关联表 | 同公司父子关系；数据库触发器拒绝跨公司关联 |
| assets、sys_task、video_merges | 当前公司；后台任务及重启恢复保持公司上下文 |
| ai_service_configs | 公司私有，成员可读取不含密钥的配置并使用，owner/admin 可新增、修改、测试、删除 |
| ai_service_providers、style_presets | 全局公共预设，可读取；修改仅平台管理员 |
| app_settings | 全局内容语言、屏蔽词与引导设置，读取可用于创作；修改仅平台管理员 |
| prompts、skills、storage、server-update | 平台操作，仅平台管理员 |
| upload、static、合并导出 | 按公司校验文件路径；新文件保存到 static/tenants/公司ID/，历史文件仅历史公司可访问 |

业务数据库统一通过租户约束层访问，未提供公司上下文时拒绝访问业务表。路由还检查 URL、查询和请求体中的
资源 ID、模型配置 ID、关联 ID 与本地媒体路径。不能用客户端 tenant_id 指定资源公司；工作空间切换接口会根据
成员关系校验所选 tenant_id。原始 SQL 只用于认证、平台管理、显式迁移与受控启动流程，禁止业务查询绕过约束层。

**历史兼容与增量迁移：**第二版迁移新增公司类型、业务 tenant_id、索引和关联保护触发器，所有原业务数据及配置
归入 `history-company`（默认历史公司），保留主键和媒体原路径。现有平台管理员额外加入历史公司。
第一阶段的个人租户及原成员关系保留，类型为 `legacy_personal`，不开放业务区、不删除、不重新分配其记录。
公司模式启动要求第二版迁移已完成；不自动迁移实际库，不再启动旧 MySQL 导入或种子维护。

需要远程 URL 的本地视频、音频和文件参考素材生成 HMAC 签名链接，限定公司、单一文件及 GET/HEAD，
默认有效期 30 分钟、最长 1 小时。签名密钥在迁移时随机生成并保存在数据库，不写入日志或响应。
不带签名的媒体必须有该公司成员会话。签名链接是临时素材授权，持有者在有效期内可访问该文件，不能更改路径或有效期。
Base64、multipart 及外部素材 URL 的既有模型协议保持不变；签名 URL 只用于原本需要厂商回访本地媒体的链路。
真实厂商回访还需要可达的 PUBLIC_BASE_URL，本地验收不进行公网部署。

**操作顺序（Windows PowerShell）：**先在原终端按 Ctrl+C 停止前后端，退出 Electron，关闭数据库写入工具。
以下按仓库默认路径示例，若使用自定义目录，先修改变量。每个命令成功后再继续；不需要重新初始化已有管理员。

```powershell
Set-Location D:\aigc-project\huobao-drama
$ErrorActionPreference = 'Stop'
$node22Dir = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation'
$env:Path = "$node22Dir;$env:Path"
node --version

$companyRoot = (Get-Location).Path
$companyDb = Join-Path $companyRoot 'data\huobao.sqlite3'
$companyMedia = Join-Path $companyRoot 'data\static'
$companyWorkspace = Join-Path $companyRoot 'backend\workspace'
Get-Item -LiteralPath $companyDb, $companyMedia, $companyWorkspace | Select-Object FullName
$companyBackup = Join-Path $companyRoot ('backups\tenant-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $companyBackup | Out-Null

Set-Location "$companyRoot\backend"
node --import tsx scripts/auth-db.ts backup $companyDb (Join-Path $companyBackup 'huobao.sqlite3')
if ($LASTEXITCODE -ne 0) { throw '备份失败，请停止' }
Copy-Item -LiteralPath $companyMedia -Destination (Join-Path $companyBackup 'static') -Recurse
Copy-Item -LiteralPath $companyWorkspace -Destination (Join-Path $companyBackup 'workspace') -Recurse
Copy-Item -LiteralPath "$companyRoot\configs" -Destination (Join-Path $companyBackup 'configs') -Recurse

# 可先复验历史数据副本：只读源库，迁移临时副本，不恢复真实任务
node --import tsx tests/tenant-history-copy.ts $companyDb
if ($LASTEXITCODE -ne 0) { throw '副本验证失败，请停止' }

# 仅在备份和副本验证成功后，由部署者主动迁移实际库
node --import tsx scripts/tenant-db.ts migrate $companyDb
if ($LASTEXITCODE -ne 0) { throw '迁移失败，请停止' }

$env:SQLITE_PATH = $companyDb
$env:HUOBAO_DATA_DIR = Split-Path -Parent $companyMedia
$env:STORAGE_PATH = $companyMedia
$env:WORKSPACE_PATH = $companyWorkspace
$env:MYSQL_AUTO_IMPORT = 'false'
$env:PORT = '5679'
npm.cmd run dev
```

另开 PowerShell 启动前端：

```powershell
$node22Dir = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation'
$env:Path = "$node22Dir;$env:Path"
Set-Location D:\aigc-project\huobao-drama\frontend
npm.cmd run dev
```

浏览器统一使用 `http://localhost:3013`。建议按以下次序验收：

1. 原平台管理员登录，确认默认历史公司仍可查看原项目、配置与媒体。
2. 用两个独立浏览器配置分别注册 A、B 用户；未加入公司前应显示等待加入，不能创建公司或访问历史数据。
3. 平台管理员在 `/platform` 创建公司 A、B，分别指定注册邮箱为 owner；A、B 到 `/company` 选择自己的公司。
4. 各自配置模型并创建项目、集、角色和素材。确认列表隔离；用开发者工具尝试对方资源 ID、配置 ID 和媒体路径，必须拒绝。
5. 另一个已注册成员加入公司后共享该公司项目；普通成员不能修改配置。公司管理员调整角色后，应即时按新权限处理。
6. 同一用户加入两家公司后切换，项目和配置列表必须随公司变化；平台管理员若不是其他公司成员，也不能进入其业务区。
7. 验证移除成员、禁用用户后旧会话被拒绝；恢复用户后需重新登录。验证最后一位 owner 不能移除或降级。
8. 真实文本、图片、视频生成、视频拼接导出和厂商回访签名素材仍需本地人工验收；不得把模拟服务测试当成真实厂商通过。

自动化检查使用临时库与本地模拟模型，不读取真实 .env；历史副本检查仅读取表结构、主键与统计，不输出数据内容：

```powershell
Set-Location D:\aigc-project\huobao-drama\backend
node node_modules/typescript/bin/tsc --noEmit
node --import tsx --test tests/auth.test.ts tests/auth-server.test.ts tests/tenant.test.ts tests/tenant-server.test.ts tests/tenant-history.test.ts ../frontend/tests/workspace-session.test.ts
node --test tests/official-provider-adapters.test.mjs
Set-Location ..\frontend
node node_modules/nuxt/bin/nuxt.mjs generate --dotenv .auth-nonexistent-env
```

备份目录已加入 Git 忽略；备份仍可能包含敏感配置，需自行妥善保管。恢复时停止所有写入，先保留当前库和 WAL/SHM，
再以第一阶段代码配套恢复第二阶段迁移前的数据库、媒体与工作区快照。不要只切换代码而继续使用第二版表结构。

## 第一阶段验收记录（历史说明，当前以公司租户模式为准）

本阶段继续使用 SQLite。公开注册只能创建普通账号及个人租户 owner，不能访问历史业务区。
平台管理员只能由部署者交互初始化。暂未实现业务资源的租户隔离，历史业务 API、模型设置、
服务器设置和 `/static/*` 媒体均只允许平台管理员会话访问。

要求 Node 22（当前已安装的 better-sqlite3 原生模块对应 Node 22）。以下在仓库根目录运行，
先停止已有后端和 Electron。`$authDb` 必须指向实际使用的数据库；桌面版应使用其 userData 数据库路径。
不得在迁移前启动新后端；认证迁移缺失时后端会拒绝启动，不自动迁移或创建空库。

```powershell
$authDb = Join-Path $PWD 'data\huobao.sqlite3'
$authBackupDir = Join-Path $PWD ('backups\auth-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $authBackupDir
Push-Location backend
node --import tsx scripts/auth-db.ts backup $authDb (Join-Path $authBackupDir 'huobao.sqlite3')
Pop-Location
Copy-Item -LiteralPath 'data\static' -Destination (Join-Path $authBackupDir 'static') -Recurse
Copy-Item -LiteralPath 'backend\workspace' -Destination (Join-Path $authBackupDir 'workspace') -Recurse

Push-Location backend
node --import tsx scripts/auth-db.ts migrate $authDb
node --import tsx scripts/auth-db.ts init-admin $authDb
Pop-Location
```

检查每一步成功后再继续。备份命令使用 SQLite 在线备份 API，拒绝覆盖已有备份；媒体和技能目录若有自定义路径，
应替换成实际路径。管理员邮箱和密码交互输入，密码不回显、不接受命令行参数。
迁移仅新增认证表及版本记录，不重建业务表、不改变已有主键；可重复执行。
旧版启动建表/种子维护和 MySQL 导入逻辑仍存在，正式启动前必须已备份；本地验收建议关闭旧库自动导入。

```powershell
# 终端一
$env:SQLITE_PATH = $authDb
$env:MYSQL_AUTO_IMPORT = 'false'
Set-Location backend
npm run dev

# 终端二，在仓库根目录打开
Set-Location frontend
npm run dev
```

访问 `http://localhost:3013/login`。验收管理员登录、历史项目查看、退出后重新跳转登录；
新注册账号登录后应停留在“工作空间暂未开放”，业务 API 和媒体返回 403；未登录返回 401。
从旧版本升级时清除浏览器站点缓存，旧版曾公开缓存的媒体副本无法由新服务远程撤回。

必要公开接口：`GET /api/v1/health`、`POST /api/v1/auth/register`、`POST /api/v1/auth/login`、
`POST /api/v1/auth/logout`。`GET /api/v1/auth/me` 要求有效会话；所有其他 API 默认要求平台管理员。
前端 HTML/JS/CSS 可公开下载，业务数据与媒体由后端鉴权。认证写请求要求可信 Origin，拒绝缺失来源和跨站来源；
开发代理使用相对 API 路径、显式 credentials，Electron 使用同源动态端口；Cookie 为 HttpOnly、SameSite=Lax、
有效期七天，HTTPS 下增加 Secure。退出会删除数据库会话。限流为单进程内存计数，每来源地址十五分钟最多二十次
注册/登录尝试，重启清空；本地 Nuxt 代理共享额度。当前不适用于多实例公网部署。

模型适配保持原有协议。将本地图片转 Base64 或 multipart 后提交的调用不需要厂商回访本站；
将本地参考图、参考视频、音频或文件转换为公网 `/static/` URL 的调用（包括 Seedance、Wan、MiniMax 的 URL 参考素材）
现在会被管理员会话校验拒绝，厂商不会持有本站 Cookie。后续需实现按素材授权、限时签名 URL 或上传对象存储。
本阶段不公开放行媒体，也未验证真实模型调用。提供给厂商的独立外部 URL 不受本站媒体鉴权影响。

自动化验证（只使用临时库，不加载真实 .env）：

```powershell
Set-Location backend
node node_modules/typescript/bin/tsc --noEmit
node --import tsx --test tests/auth.test.ts tests/auth-server.test.ts
Set-Location ..\frontend
node node_modules/nuxt/bin/nuxt.mjs generate --dotenv .auth-nonexistent-env
```

测试不覆盖真实浏览器 Cookie、交互密码输入或 Electron 打包运行，这些需要本地页面验收。
恢复备份前停止服务，并完整保留现库及 WAL/SHM；恢复数据库与对应媒体/工作区快照时使用原版本代码。

<div align="center">

**基于 TypeScript 全栈的 AI 短剧自动化生产平台**

[![Node Version](https://img.shields.io/badge/Node.js-20+-339933?style=flat&logo=node.js)](https://nodejs.org)
[![Vue Version](https://img.shields.io/badge/Vue-3.x-4FC08D?style=flat&logo=vue.js)](https://vuejs.org)
[![License](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc-sa/4.0/)
[![下载](https://img.shields.io/github/v/release/chatfire-AI/huobao-drama?style=flat&logo=github&label=%E4%B8%8B%E8%BD%BD)](https://github.com/chatfire-AI/huobao-drama/releases/latest)

[中英双语](README.md) | **简体中文** | [English](README.en.md) | [日本語](README.ja.md) | [한국어](README.ko.md)

[功能特性](#-功能特性) • [快速开始](#-快速开始) • [图文教程](#-图文教程) • [桌面版](#-桌面应用推荐) • [部署指南](#-部署指南)

<p>
  <a href="https://api.firemux.cn">
    <img src="docs/images/api-key-cta.svg" width="380" alt="获取 FireMux API Key" />
  </a>
</p>

<p>
  <a href="https://firemux.cn/#opensource">
    <img src="docs/images/open-source-download-cta.svg" width="380" alt="开源项目与下载" />
  </a>
</p>

</div>

---

## 📖 项目简介

Huobao Drama 是一个基于 AI 的短剧自动化生产平台，实现从剧本生成、角色设计、分镜制作到视频合成的全流程自动化。

### 🎯 核心价值

- **🤖 AI 驱动**：使用大语言模型解析剧本，提取角色、场景和分镜信息
- **🎨 智能创作**：AI 绘图生成角色形象和场景背景
- **📹 视频生成**：基于文生视频和图生视频模型自动生成分镜视频
- **🔄 工作流**：完整的短剧制作工作流，从创意到成片一站式完成

### 🛠️ 技术架构

```
frontend/   — Nuxt 3 + Vue 3 + TypeScript (纯 CSS，无 UI 框架)
backend/    — Hono + Drizzle ORM + Mastra AI Agents + better-sqlite3
backend/workspace/skills/ — Agent 技能定义 (SKILL.md，支持界面在线编辑)
desktop/    — Electron 桌面版（主进程 + esbuild 打包 + electron-builder 出 dmg/exe）
data/       — 生成资源文件与 SQLite 数据库
```

---

## ✨ 功能特性

### 🎭 角色管理

- ✅ AI 生成角色形象
- ✅ 批量角色生成
- ✅ 角色图片上传和管理

### 🎬 视频任务

- ✅ AI 自动生成视频任务
- ✅ 场景描述和视频提示词生成
- ✅ 按任务批量生成视频

### 🎥 视频生成

- ✅ 文生视频自动生成
- ✅ FFmpeg 单镜头合成与字幕处理
- ✅ 整集拼接导出

### 📦 资源管理

- ✅ 素材库统一管理
- ✅ 本地存储支持
- ✅ 任务进度追踪

### 🤖 AI Agents

内置 4 个 Mastra Agent，支持数据库配置和 Skill 扩展：

| Agent | 职责 |
|---|---|
| `script_rewriter` | 小说 → 格式化剧本改写 |
| `extractor` | 角色 / 场景 / 道具智能提取与去重 |
| `storyboard_breaker` | 剧本 → 分镜序列拆解 |
| `prompt_generator` | 角色/场景/道具图片提示词 + 分镜视频提示词生成 |

### 🌐 多语言界面

界面内置 **中文 / English / 日本語 / 한국어** 四种语言，并可全局设置 AI 生成内容的语言。

### 🔌 多厂商适配

| 类型 | 支持厂商 |
|---|---|
| **文本** | OpenAI(兼容接口)、Gemini |
| **图片** | OpenAI、Gemini、火山引擎 |
| **视频** | 火山引擎 Seedance 2.0(标准 / Fast / Mini)、MiniMax H3、阿里云百炼 Wan 3.0 (Prime / 标准) |

---

## 🚀 快速开始

### 📋 环境要求

| 软件 | 版本要求 | 说明 |
|---|---|---|
| **Node.js** | 20+ | 前后端运行环境 |
| **npm** | 9+ | 包管理工具 |

> **数据库零安装**：内置 SQLite（单文件，随项目数据目录存放），无需安装任何数据库服务。
> **FFmpeg 无需安装**：项目通过 `ffmpeg-static` / `ffprobe-static` npm 包内置二进制，开箱即用。

### ⚙️ 环境变量

无需配置文件，通过环境变量设置（均有默认值，本地开发可零配置启动）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `SQLITE_PATH` | `<仓库根>/data/huobao.sqlite3` | SQLite 数据库文件位置 |
| `PORT` | `5679` | 后端服务端口 |
| `STORAGE_PATH` | `<仓库根>/data/static` | 生成文件存储目录 |
| `HUOBAO_DATA_DIR` | — | 桌面版由 Electron 主进程注入（userData 数据根） |
| `WORKSPACE_PATH` | `backend/workspace` | Agent 技能/提示词目录（桌面版指向 userData 可写副本） |
| `FRONTEND_DIST` | `frontend/dist` | 前端静态产物目录 |
| `FFMPEG_BIN` / `FFPROBE_BIN` | npm 内置二进制 | 自定义 ffmpeg/ffprobe 可执行文件路径 |
| `PUBLIC_BASE_URL` | — | Seedance 引用本地参考资源时所需的公网地址（服务器部署用） |

> **说明**：AI 服务的 API Key、Base URL 和模型参数全部在 Web 界面的「设置」页配置并入库，不在配置文件/环境变量中维护。

### 📥 安装依赖

```bash
# 克隆项目
git clone https://github.com/chatfire-AI/huobao-drama.git
cd huobao-drama

# 安装后端依赖
cd backend && npm install

# 安装前端依赖
cd ../frontend && npm install
```

### 🎯 启动项目

#### 方式一：开发模式（推荐）

前后端分离，支持热重载：

```bash
# 终端1：启动后端
cd backend
npm run dev

# 终端2：启动前端
cd frontend
npm run dev
```

- 前端地址: `http://localhost:3013`
- 后端 API: `http://localhost:5679/api/v1`
- 前端自动代理 `/api` 和 `/static` 到后端

#### 方式二：单服务模式

后端同时提供 API 和前端静态文件：

```bash
# 1. 构建前端
cd frontend && npm run generate

# 2. 复制构建产物到后端读取的目录（generate 产物在 .output/public，后端只读取 frontend/dist）
cp -r .output/public dist

# 3. 启动后端
cd ../backend && npm start
```

访问: `http://localhost:5679`

### 🗄️ 数据库

内置 SQLite（`better-sqlite3` + WAL 模式），数据库表在首次启动时自动创建（幂等重放 DDL 与种子数据），默认文件位于 `data/huobao.sqlite3`，可通过 `SQLITE_PATH` 重定向。桌面版数据存放在用户数据目录（`~/Library/Application Support/HuobaoDrama/data/`）。

从旧版 MySQL 迁移数据：

**启动时自动迁移（推荐）**：显式配置了 MySQL（`DATABASE_URL` 或 `MYSQL_HOST`）且 SQLite 为空库时，后端启动会自动探测并一次性导入全部表（行数逐表校验、单事务原子写入、失败自动回滚并在下次启动重试、成功后写 `.mysql-imported` 标记避免重复）。设 `MYSQL_AUTO_IMPORT=false` 可关闭。

```bash
# 也可手动执行（目标库非空需加 --force，写入前自动备份）
cd backend && npx tsx scripts/import-mysql-to-sqlite.ts
```

> 迁移只覆盖数据库行；旧部署 `data/static/` 下的图片/视频等媒体文件需手动拷贝，否则历史素材无法访问。

### 🔑 首次使用：配置 AI 服务

启动后所有 AI 功能（文本/生图/视频）都需要先配置模型服务，未配置时页面顶部会有横幅引导：

1. 打开「设置」页
2. 在「火宝快捷配置」中粘贴 Huobao API Key（[前往 api.firemux.cn 获取](https://api.firemux.cn)），一键写入文本、图片、视频三条推荐配置
3. 或使用「手动模板」按厂商逐个添加，支持连通性测试

配置完成横幅自动消失，即可开始创建剧集生产。

---

## 📖 图文教程

从小说到成片的完整制作流程。左侧进度栏始终标示当前所处阶段，跟着走即可。

### 第 1 步 · 创建项目

首页点「新建项目」，填写剧名并选择**画面比例**（横屏 16:9 / 竖屏 9:16，创建后不可改）与**画面风格**（3D / 真实感等，影响全局生图提示词）。

<p align="center">
  <img src="docs/screenshots/02-create-drama.png" alt="新建项目" width="800">
</p>

项目卡片即项目列表，随时点入续作：

<p align="center">
  <img src="docs/screenshots/01-projects.png" alt="项目列表" width="800">
</p>

### 第 2 步 · 配置 AI 服务（首次）

设置页「火宝快捷配置」粘贴 API Key 一键写入三条推荐配置；或用「手动模板」按厂商自选模型（顶栏可随时切换当前模型，见第 5 步）。

<p align="center">
  <img src="docs/screenshots/03-settings-quick.png" alt="AI 服务配置" width="800">
</p>

### 第 3 步 · 剧本阶段

进入剧集工作台，先粘贴**原始内容**（小说文本），再点「AI 改写」生成拍摄剧本——按集拆分、标注场景与角色，改写时可换文本模型、调语气。满意后「保存并进入制作」。

<p align="center">
  <img src="docs/screenshots/05-script.png" alt="剧本阶段" width="800">
</p>

### 第 4 步 · 资产制作

对剧本执行**提取**，自动获得角色 / 场景 / 道具清单；逐个点「生成形象」产出一致性参考图（也可批量）。生成的资产图会在后续生视频时作为参考素材注入。

<p align="center">
  <img src="docs/screenshots/06-assets.png" alt="资产制作" width="800">
</p>

### 第 5 步 · 分镜与视频

「视频制作」页先**拆分分镜**（AI 按镜头节奏切分并生成视频提示词），然后：

- 顶栏选择本次使用的**视频模型**（Seedance / Wan 3.0 / MiniMax…），分辨率与时长档位随之联动
- 右侧检查 / 微调每个分镜的提示词（`@角色名` 自动映射参考图）
- 点「批量生成视频」发起任务，失败任务可一键「重试失败」

<p align="center">
  <img src="docs/screenshots/07-storyboard.png" alt="分镜拆分" width="800">
</p>

<p align="center">
  <img src="docs/screenshots/08-videos.png" alt="视频生成" width="800">
</p>

### 第 6 步 · 拼接导出

勾选镜头（悬停可预览单个镜头视频），点「开始拼接」，FFmpeg 自动合成为完整剧集成片，支持在线播放与下载。完成后点「标记完成」，左侧进度栏点亮。

<p align="center">
  <img src="docs/screenshots/09-export.png" alt="拼接导出" width="800">
</p>

剧集列表随时展示各集制作状态，点「进入制作」继续未完成的集：

<p align="center">
  <img src="docs/screenshots/04-episodes.png" alt="剧集列表" width="800">
</p>

---

## 📦 部署指南

### 🖥️ 桌面应用（推荐）

**⬇️ 预编译安装包下载：[macOS Apple Silicon](https://installer.firemux.site/huobao-drama/v4.0.11/HuobaoDrama-4.0.11-arm64.dmg) · [macOS Intel](https://installer.firemux.site/huobao-drama/v4.0.11/HuobaoDrama-4.0.11.dmg) · [Windows x64](https://installer.firemux.site/huobao-drama/v4.0.11/HuobaoDrama.Setup.4.0.11.exe) · [GitHub Releases（海外）](https://github.com/chatfire-AI/huobao-drama/releases/latest)**

| 平台 | 下载文件 |
|---|---|
| macOS（Apple Silicon，M 系列） | `HuobaoDrama-4.0.11-arm64.dmg` |
| macOS（Intel） | `HuobaoDrama-4.0.11.dmg` |
| Windows | `HuobaoDrama.Setup.4.0.11.exe` |

> 国内用户请用腾讯云镜像直链下载（GitHub 在国内访问不稳定）。应用内更新器同样国内源优先、GitHub 兜底。

**命令行安装（推荐，免修复）**：用 curl 下载不会触发 macOS 隔离属性，安装后双击即开，不会遇到「已损坏」提示（Apple Silicon 把 `arm64` 文件名换成对应版本，Intel 用无后缀 dmg）：

```bash
curl -L -o /tmp/HuobaoDrama.dmg https://installer.firemux.site/huobao-drama/v4.0.11/HuobaoDrama-4.0.11-arm64.dmg \
  && hdiutil attach -nobrowse /tmp/HuobaoDrama.dmg \
  && cp -R /Volumes/HuobaoDrama*/HuobaoDrama.app /Applications/ \
  && hdiutil detach /Volumes/HuobaoDrama*
```

无需构建 —— 下载 dmg/exe 直接安装即可，已安装客户端会通过内置更新器自动升级。（如需从源码自行打包，见下方命令。）

双击安装、开箱即用的桌面版（macOS + Windows）：数据库（SQLite）、生成的媒体文件、Agent 技能全部存放在用户数据目录，卸载应用不影响数据。

```bash
# 一键打包（前端 generate → 后端 esbuild → electron-builder）
npm run dist        # macOS dmg（arm64 + Intel）
npm run dist:win    # Windows NSIS 安装器（win-x64，可在 macOS 上交叉打包）

# 产物
# desktop/release/HuobaoDrama-<版本>-arm64.dmg        (Apple Silicon)
# desktop/release/HuobaoDrama-<版本>.dmg              (Intel)
# desktop/release/HuobaoDrama Setup <版本>.exe        (Windows)
```

安装说明：

- macOS 未签名包首次打开可能提示「App 已损坏，无法打开」（Apple Silicon 常见），这是 Gatekeeper 隔离属性导致，并非文件损坏。两种修复方式任选：
  1. **dmg 内自带修复脚本**：把 app 拖入「应用程序」后，双击 dmg 窗口底部的「如提示已损坏请双击我.command」，自动完成修复；
  2. 或终端执行 `sudo xattr -cr /Applications/HuobaoDrama.app`。

  修复只需一次，之后双击图标即可启动，应用内自动更新也不受影响。
- Windows 未签名包 SmartScreen 会提示「更多信息 → 仍要运行」
- 用户数据目录：`~/Library/Application Support/HuobaoDrama/`（数据库、生成的媒体、技能在线编辑的副本）
- 内置 FFmpeg/FFprobe 二进制，无需系统安装
- Electron 锁定 37.x：better-sqlite3 的 win32 预编译最高覆盖到该版本的 ABI（交叉打包免编译的关键）
- 应用内点击外部链接（如「前往 api.firemux.cn 获取 Key」）直接用系统浏览器打开

#### 🔄 应用内更新（无需 Apple 签名）

桌面版内置更新器（与 Tauri 同类方案：macOS 目录替换 / Windows 静默安装，本地 sha256 校验）。发布新版流程：

```bash
# 1. 改 desktop/package.json 的 version，然后打包
npm run dist        # macOS（产出 dmg + 更新用 zip）
npm run dist:win    # Windows（产出 Setup.exe）

# 2. 生成版本清单 release/latest.json（含各平台产物 sha256）
cd desktop && npm run feed

# 3. 发布：把 latest.json + 安装包 + zip 上传到 GitHub Release（tag 形如 v1.0.1）
```

已安装的客户端会在启动后自动检查清单（也可在「设置 → 关于更新」手动检查），发现新版即提示下载安装。自定义清单地址：`HUOBAO_UPDATE_FEED` 环境变量。

桌面版开发调试：

```bash
npm run build:frontend   # 前端静态产物（frontend/.output/public）
cd desktop && npm run dev  # 打包后端 bundle 并以 Electron 窗口运行
```

> 已知限制：Seedance 视频模型引用本地参考资源时需要 `PUBLIC_BASE_URL` 公网地址，桌面版无公网入口，该场景会得到明确的中文报错；文生视频/图片等其余能力不受影响。

---

### 🏭 服务器部署方式

```bash
# 1. 构建前端
cd frontend && npm run generate

# 2. 复制构建产物（generate 产物在 frontend/.output/public，后端只读取 frontend/dist，缺此步 API 正常但页面 404）
cp -r .output/public dist && cd ..

# 3. 启动后端
cd backend && npm start
```

需要上传到服务器的文件：

```
backend/                    # 后端源码 + node_modules
backend/workspace/skills/   # Agent 技能文件
frontend/dist/              # 前端构建产物
data/                       # 数据目录（首次运行自动创建）
```

#### Nginx 反向代理

```nginx
server {
    listen 80;
    server_name your-domain.com;

    # 参考视频/音频上传最大 50MB
    client_max_body_size 100m;

    # 生成的图片/视频直连磁盘，不经过 Node：sendfile 零拷贝 + 长缓存
    # （产物按 uuid 命名、内容不变，可安全 immutable 缓存）
    location /static/ {
        alias /path/to/huobao-drama/data/static/;
        sendfile on;
        tcp_nopush on;
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    location / {
        proxy_pass http://localhost:5679;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

> 媒体加载优化：生成图片时后端会自动产出 400px 缩略图（`*_thumb.webp`）供列表页加载，视频会抽取海报帧（`*_poster.jpg`）作为封面，前端仅在点开大图/播放时才加载原文件。历史存量文件可在 `backend/` 下执行 `npm run backfill-artwork` 一次性补齐。

### 🐳 Docker 部署（含应用内更新）

**方式一：预构建镜像（免克隆、免构建）**：多架构镜像（`linux/amd64` + `linux/arm64`），x86 服务器与 ARM 设备自动匹配

```bash
docker pull huobao/huobao-drama:4.0.6

docker run -d \
  --name huobao-drama \
  -p 5679:5679 \
  -v huobao-data:/app/data \
  --restart unless-stopped \
  huobao/huobao-drama:4.0.6
```

**方式二：docker compose（源码构建 + Watchtower 应用内更新）**：根目录提供一体化 `Dockerfile`（前端 generate + 后端依赖/运行时三阶段，后端与服务器部署一致走 tsx）与 `docker-compose.yml`（应用 + Watchtower）：

```bash
# 1. 配置环境（Watchtower 令牌，app 与 watchtower 两侧必须一致）
cp .env.example .env   # 修改 WATCHTOWER_TOKEN

# 2. 构建并启动（发布时注入版本号，供「关于更新」比对）
HUOBAO_VERSION=4.0.5 docker compose up -d --build

# 3. 访问 http://localhost:5679
```

- **数据持久化**：命名卷 `huobao-data` 挂载 `/app/data`（SQLite + 生成的图片/视频 + workspace/skills，更新镜像不丢数据）
- **应用内更新**：compose 自带 [Watchtower](https://containrrr.dev/watchtower/) sidecar（`--label-enable` 只更新标记容器，`--cleanup` 清旧镜像，每天自检一次）。设置页「关于更新」可检查新版本并「立即更新」——后端经 Watchtower HTTP API 触发，拉新镜像重建容器，几分钟后刷新页面即可
- **手动模式**：`docker-compose.yml` 中删除 app 的 `HUOBAO_WATCHTOWER_*` 两个环境变量（或整个 watchtower 服务）后，「关于更新」退化为新版本提示 + 手动命令 `docker compose pull && docker compose up -d`
- **发布镜像**：`docker buildx build --platform linux/amd64,linux/arm64 --build-arg HUOBAO_VERSION=x.y.z -t huobao/huobao-drama:x.y.z -t huobao/huobao-drama:latest --push .`，版本清单与桌面版共用 GitHub Releases 的 `latest.json`（可用 `HUOBAO_UPDATE_FEED` 覆盖）

---

## 🎨 技术栈

### 后端

- **运行时**: Node.js 20+
- **Web 框架**: Hono
- **ORM**: Drizzle ORM + better-sqlite3（WAL 模式）
- **AI Agent**: Mastra + AI SDK (OpenAI compatible)
- **视频处理**: FFmpeg (fluent-ffmpeg + 内置二进制)
- **图片处理**: Sharp

### 桌面端

- **壳**: Electron（utilityProcess 承载后端，BrowserWindow 同源加载）
- **打包**: esbuild（后端单文件 bundle）+ electron-builder（dmg arm64/x64，NSIS win-x64）

### 前端

- **框架**: Nuxt 3 (SPA 模式)
- **语言**: Vue 3 + TypeScript
- **路由**: 文件路由 (Vue Router 4)
- **样式**: 纯 CSS + CSS Variables
- **图标**: Lucide Vue
- **国际化**: vue-i18n（中文 / English / 日本語 / 한국어）

---

## 📝 常见问题

### Q: 桌面版数据存在哪里？

A: `~/Library/Application Support/HuobaoDrama/data/`（SQLite 数据库 + 生成的图片/视频），技能在线编辑的副本在同级 `workspace/` 目录。开发模式下则使用仓库 `data/` 目录。

### Q: 旧版 MySQL 数据怎么迁移到 SQLite？

A: 保持 MySQL 可连接（环境变量或 `backend/.env`），执行 `cd backend && npx tsx scripts/import-mysql-to-sqlite.ts`，脚本会自动建表、逐表导入并校验行数（目标库非空需加 `--force`，写入前自动备份）。

### Q: FFmpeg 未安装或找不到？

A: 无需安装。项目内置 `ffmpeg-static` / `ffprobe-static` 二进制（桌面版随包携带）。系统 `PATH` 中的 FFmpeg 也不会冲突，也可通过 `FFMPEG_BIN`/`FFPROBE_BIN` 显式指定。

### Q: 页面顶部提示「尚未配置模型」？

A: 这是正常的首次部署引导。前往「设置」页，用「火宝快捷配置」粘贴 API Key 一键写入，或通过「手动模板」按厂商添加。文本、图片、视频三类均有启用中的配置后横幅自动消失。

### Q: 前端无法连接后端 API？

A: 检查后端是否启动，端口是否正确。开发模式下前端代理配置在 `frontend/nuxt.config.ts`。

### Q: 数据库表未创建？

A: 后端会在首次启动时自动创建所有表，检查日志确认初始化是否成功。

---

## 📋 更新日志

### v4.0.0 (2026-08)

#### 🖥️ 桌面应用 + 数据库迁移

- Electron 桌面版（macOS dmg，arm64/x64 双架构）
  - 双击安装、开箱即用：自动选择端口、单实例锁、崩溃隔离的后端子进程
  - 用户数据隔离：SQLite 库 / 生成媒体 / 技能副本均存放于 userData 目录
  - 内置 FFmpeg/FFprobe 随包分发；workspace 技能模板首启动拷贝、升级只补缺不覆盖
- 数据库从 MySQL 完全迁移到 SQLite（better-sqlite3 + WAL）
  - 业务代码零改动（Drizzle 查询层天然可移植），DDL 幂等重放
  - 新增一次性导入脚本 `import-mysql-to-sqlite.ts`（逐表行数校验 + 自动备份）
- 后端 esbuild 单文件打包（externals：sharp/better-sqlite3/ffmpeg 二进制包）
- 移除 Docker/MySQL 部署方式（git 历史可找回）

### v3.1.0 (2026-09)

- 新增阿里云百炼 Wan 3.0 视频模型（Prime / 标准，支持官方 input.media/parameters 入参）
- 工作台顶栏新增分辨率选择器，按厂商显示原生档位（Seedance 480p/720p、MiniMax 768P/2K、Wan 480P/720P/1080P）
- 默认视频模型调整为 Seedance 2.0 Mini
- 修复切换视频模型时厂商/模型错配导致的生成报错
- 批量视频：选择模式 + 生成前确认（镜头数/总时长/模型/分辨率），失败任务一键重试
- 分镜时长在视频生成参数区直接编辑保存，单次/批量生成统一生效
- 真人/敏感内容审核失败时提示切换模型重试

### v3.0.0 (2026-08)

#### 🚀 部署与体验优化

- Docker 部署就绪改造
  - MySQL / 应用健康检查，应用等待数据库就绪后启动
  - 数据库初始化增加重试，容器编排下首次部署零人工干预
  - 移除系统 FFmpeg 依赖，全面使用内置二进制
  - Agent skills 目录 volume 持久化（设置页在线编辑不丢失）
  - 新增 `docker/init.sql` 及导出脚本（DBA 审核 / 预建表）
- 首次使用引导
  - 未配置 AI 服务时全站顶部横幅提示并引导至设置页
  - 设置页新增「火宝快捷配置」：一个 Key 写入文本/图片/视频三条推荐配置
  - 未配置模型的报错中文化并指引设置页
- 视频模型默认调整为 Seedance 2.0 Fast
- 厂商收敛：仅保留 OpenAI / Gemini / 火山引擎
- 工作台：任务列表抽屉、流水线大环节状态、选择性拼接（拼接前校验视频文件存在）
- 素材库改版、@提及优化、剧集列表重构

### v2.0.0 (2026-04)

#### 🚀 重大更新

- 项目全面迁移至 TypeScript 技术栈
  - 后端：Hono + Drizzle ORM + mysql2
  - 前端：Nuxt 3 + Vue 3
  - AI Agent：Mastra 框架
- 重做单集工作台 UI 和生产流程
  - 更紧凑的控制台布局
  - 重做分镜编辑区
  - 重做镜头图、视频、合成、导出界面
- 新增 Docker 部署支持，前后端合并为单镜像
- 增加运行时 Skill 加载机制
- 扩展多厂商媒体 Adapter
  - 图片：OpenAI、Gemini、火山引擎、阿里
  - 视频：火山引擎/Seedance、Vidu、阿里
- 优化本地文件处理与参考图按需转码

### v1.0.4 (2026-01-27)

- 引入本地存储策略，规避外部资源链接失效
- Base64 参考图嵌入式传输
- 修复镜头切换状态重置问题
- 添加场景迁移至章节

### v1.0.3 (2026-01-16)

- 优化数据库并发访问性能
- Docker 跨平台支持 host.docker.internal

### v1.0.2 (2026-01-14)

- 修复视频生成 API 响应解析问题
- 添加 OpenAI Sora 视频端点配置
- 优化错误处理和日志输出

---

## 📄 许可证

本项目采用 **[CC BY-NC-SA 4.0](LICENSE)**（署名-非商业性使用-相同方式共享 4.0 国际）许可证。

- ✅ 个人使用、学习研究、非商业项目均可自由使用
- ✅ 允许修改与再分发，但须署名并以相同许可证共享
- ❌ **禁止商用**——未经作者书面许可，不得将本项目整体或部分用于任何商业目的（包括付费服务、商业部署、转售等）

许可证全文见 [LICENSE](LICENSE)。

---

## 🤝 贡献指南

欢迎提交 Issue 和 Pull Request！

1. Fork 本项目
2. 创建特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交改动 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 开启 Pull Request

常用检查命令：

```bash
cd backend && npm run typecheck
cd ../frontend && npm run generate  # 产出 index.html；npm run build 不产出
```

---

## 💬 微信群

扫码加入微信群交流：

<div align="center">
  <img src="docs/images/wx-group.png" width="200" alt="微信群二维码" />
</div>

---

> _"让 AI 帮我们做更有创造力的事"_

## 🔗 友情链接

本项目已获得 [LINUX DO](https://linux.do/) 社区链接认可。

- [LINUX DO](https://linux.do/) — 真正的开源精神，共建共享的技术社区

---
