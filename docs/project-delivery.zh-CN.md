# 火宝短剧二次开发项目交付说明

本文面向使用者和接手维护者，说明项目来源、本人改造范围、实现依据、部署现状及限制。功能描述以本仓库代码和 Git 历史为准，验证结论区分自动测试、部署者反馈与待验收项目。最后一节为供本人审核的第一人称感悟初稿。

提供同内容的 [Word 版本](project-delivery.zh-CN.docx)，部署记录另有 [Word 文件](deployment-record.zh-CN.docx)。Markdown 作为版本管理源文件，修改后在仓库根执行 `python scripts/export-delivery-docx.py` 重新生成，不需要额外 Python 依赖。Word 文件包含标题、表格和命令段落，长命令建议从 Markdown 源复制；实际 Word/WPS 分页和字体效果仍需本人打开审核。

## 1. 项目介绍与成果边界

原项目为 **Huobao Drama（火宝短剧）**，来源是 [chatfire-AI/huobao-drama](https://github.com/chatfire-AI/huobao-drama)。本二次开发仓库为 [llrznhy/AIGC-drama](https://github.com/llrznhy/AIGC-drama)。原项目许可证见根目录 [LICENSE](../LICENSE)；本次改造保留原项目署名和许可证，本文不代表额外商业授权。

平台将短剧创作组织为“创建项目 → 剧本处理与剧集拆分 → 角色、场景、道具 → 分镜 → 图片和视频生成 → 素材管理与视频合并/导出”。适合公司内部人员共用创作资源、由公司管理员配置模型服务的演示和协作场景；当前没有项目级细分授权、计费或套餐系统。

**原项目已有能力**包括项目/剧集/角色/场景/道具/分镜编辑、多种模型服务适配框架、Agent 工具、生成任务与轮询、媒体处理、FFmpeg 合并、模型设置、提示词/技能工作区、Nuxt 页面及 Electron 桌面工程。这些不是本人从零开发的成果。

**本人改造的重点**是已有模型接口兼容修订、账号与会话、公司和成员管理、公司数据与媒体隔离、SQLite/PostgreSQL 双运行驱动、显式数据迁移，以及单服务器 Docker/HTTPS 部署与备份恢复。原有设置页视觉与模板流程保留，增加的是身份、权限和公司作用域约束。

## 2. 技术方案

| 层次 | 当前实现及依据 |
|---|---|
| 前端 | TypeScript、Nuxt 3、Vue 3、Vue Router、vue-i18n、lucide-vue-next；见 `frontend/package.json`。源码位于 `frontend/app`，`nuxt.config.ts` 使用 `ssr: false`，生产 `generate` 静态输出 |
| 前端入口 | 登录/注册和公司/平台页面在 `app/pages`；项目详情动态路由在 `app/views`，由 Nuxt `pages:extend` 注册。`useApi/useAuth`、全局路由守卫和认证插件统一恢复会话及处理 401 |
| 后端 | Node 22、TypeScript、Hono、`@hono/node-server`；入口 `backend/src/index.ts`，业务路由位于 `src/routes`，生产使用 `node --import tsx src/index.ts` |
| 数据层 | Drizzle 表定义和业务查询适配层；SQLite 用 better-sqlite3，PostgreSQL 用 pg。`connection.ts` 提供 Promise 接口和事务，`business.ts` 对接既有查询调用，`tenant-db.ts` 处理公司约束 |
| 模型/Agent | 继承 Mastra、AI SDK 和 provider adapter 架构；文本通过配置的模型服务，图片/视频通过适配器构造请求、解析和轮询。不同供应商协议不能只靠替换模型名称互通 |
| 文件与媒体 | 本地文件系统保存图片/视频，FFmpeg/FFprobe、Sharp 处理媒体；普通访问经过公司鉴权，确需厂商回访时按文件生成限时签名 URL |
| 部署 | 单应用实例，应用镜像包含前端静态文件和后端，PostgreSQL 16、Caddy 单独容器；仅代理公开 80/443，数据库/应用不发布公网端口 |

### 本地与云端数据库的关系

默认 `DB_DRIVER=sqlite`，本地默认文件 `data/huobao.sqlite3`，也可显式设置 `SQLITE_PATH`。`DB_DRIVER=postgres` 时必须提供 `POSTGRES_URL`；Compose 用 secret 文件经 `runtime-env.cjs` 在进程环境中构造该 URL，不复用旧 MySQL 脚本的 `DATABASE_URL`。

两种驱动共用公司权限和业务流程，但连接的是**两份独立数据**。本地修改不会自动同步到云端，云端新增内容也不会回写本机 SQLite。SQLite → PostgreSQL 是一次显式导入，不是实时同步、双写或双向迁移系统。连接失败或迁移未完成明确报错，不回退 SQLite。

SQLite 仍使用底层同步原生库，外层异步接口串行协调访问和事务；PostgreSQL 通过连接池异步执行并在事务内固定连接。不能将“接口异步化”理解为 SQLite 底层已变成并行网络数据库。旧 MySQL 一次性导入文件保留作历史代码，不是当前可选运行驱动。

## 3. Git 历史和分支范围

收尾前的本地历史是一条连续链：

`24d4c17 → 8ff2fc8 → 0b83231 → 7b56503 → 61b1446 → 880ea16 → 404db24`

| 提交/阶段分支 | 实际成果 | 收尾前状态 |
|---|---|---|
| `8ff2fc8` | 图片/视频兼容 API 及文本 HTTP 错误诊断修订 | 已在原 master，不是此次待合并的新提交 |
| `0b83231` | 修正私有包下载链接 | 原 master 基点，保留其成果 |
| `7b56503` / `feature/user-auth` | 登录注册、账号会话、第一阶段管理员业务保护与脱敏 | 认证检查点；本地保留此分支 |
| `61b1446` / `feature/tenant-management` | 公司模式、成员/平台管理、业务和媒体隔离、页面兼容修复 | 包含认证提交 |
| `880ea16` / `feature/cloud-database` | 双驱动异步适配、PostgreSQL 迁移/导入及历史副本验收 | 包含公司及认证提交 |
| `404db24` / `feature/deployment` | Compose、HTTPS、安全代理、持久化、备份恢复及本地 Docker/TTY 验收 | 包含上述所有开发阶段；当前云端运行版本 |

因此无需重复合并公司和数据库分支。以最终远端核对为准，将部署分支连同本轮交付文档纳入 master 即可；保留所有开发分支，不重写历史。收尾前 master 尚不包含 `7b56503 / 61b1446 / 880ea16 / 404db24`。后续合并会改变 master 指针，不会自动改变 ECS 上的 `404db24` 容器。

本轮刷新远端并查询后，origin 上的三个功能分支正是 tenant-management、cloud-database、deployment，分别为 `61b1446`、`880ea16`、`404db24`；origin/master 为 `0b83231`，与本地指针一致，认证分支仅在本地保留。`origin` 和 `upstream` 的实际 URL 都是 `https://github.com/llrznhy/AIGC-drama.git`，名字为 upstream 不代表它指向原开源仓库。当前关系适合把包含交付文档的 deployment 分支 fast-forward 到 master，不重复合并祖先分支、不强推、不删除分支。

## 4. 具体修改、文件与验证依据

### 4.1 模型接口兼容和错误定位

**需求：**部分兼容服务的模型名、请求体、路由和完成状态与原厂接口不同，直接使用原协议会失败。

**实际修改：**`8ff2fc8` 在 `backend/src/services/adapters/openai-image.ts` 对 `doubao-seedream-*` 使用简化请求，移除 `size/n/response_format`；在 `volcengine-video.ts` 兼容 `doubao-seedance-2.0` 别名，调用 `/videos` 与 `/videos/:id`，发送 `prompt/mode/aspect_ratio` 等参数，接受 `completed` 状态。`backend/src/agents/index.ts` 增加文本 HTTP 状态及错误体诊断；后续认证阶段添加统一日志脱敏层。

**效果与限制：**保留已调整的请求协议，而不是在多租户或数据库适配时换回原厂请求。当前该 Seedance 适配实际发送纯文生视频，已绑定参考图/视频/音频仍不会进入请求；代码虽构造参考 content，也不能据此声称多模态生效。文本错误体仍含业务诊断信息，已知密钥和敏感字段脱敏不等于任意第三方内容均可公开发布。

**验证：**Git diff 可确认协议差异；此前记录的模型相关测试 19/19 通过，只证明对应自动测试范围。本轮不调用收费模型，不将结构测试等同真实厂商联调或公网生成通过。该修改早于四个阶段提交，已经在 master，不能重复计算为新的合并工作。

### 4.2 账号、会话和登录注册

**需求：**原本单用户业务区需要身份识别，登录退出可撤销，不能让公开注册用户取得平台管理权。

**修改与文件：**`db/auth-schema.ts`、`auth-migrations.ts` 新增 users、user_sessions、tenants、tenant_memberships；`services/auth.ts` 使用带随机盐的 scrypt 密码哈希、随机会话令牌及数据库令牌摘要，7 天会话期限；`routes/auth.ts` 提供 register/login/logout/me，校验输入、限流及 CSRF。`middleware/access.ts` 默认保护业务和媒体；`utils/secrets.ts`、日志中间件和配置路由处理凭据脱敏。健康检查和必要认证入口公开，注册身份固定普通用户。

前端新增 `pages/login.vue`、`register.vue`、`workspace-pending.vue`，`composables/useAuth.ts`、`useApi.ts`、`middleware/auth.global.ts`、`plugins/auth.client.ts` 与 `components/AuthAccount.vue` 提供登录恢复、401 跳转及退出。管理员通过 CLI 交互初始化，没有默认管理员密码。

**效果与验证：**HttpOnly Cookie 不将会话令牌交给前端存储；登出删除会话。`auth.test.ts`、`auth-server.test.ts` 覆盖注册/重复账号、密码和访问控制；本地 Docker 与浏览器还验证 HTTPS Cookie、登录刷新和退出。本轮不重设任何实际用户密码。

### 4.3 公司、成员与平台权限

**需求：**一个租户代表一家公司；公司管理员管理本公司，不能等同平台管理员。

**修改与文件：**`routes/companies.ts`、`services/auth.ts`、`db/tenant-migrations.ts`，前端 `pages/company.vue`、`platform.vue`、`utils/roles.ts`。平台管理员创建公司、指定已注册 owner，查看用户和租户、禁用/恢复用户；owner/admin 添加已注册成员和维护模型，只有 owner 可调整 owner。普通用户注册后等待加入，不自动开放个人空间。

**效果与验证：**权限每次请求重新校验；禁用用户撤销全部会话，移除成员撤销其该公司会话。事务和锁防止并发删除最后一位 owner。旧个人租户保留为 `legacy_personal`，不删除、不改归属且不开放创作。`tenant.test.ts`、`tenant-server.test.ts` 覆盖角色、失效和并发 owner 保护。当前未实现用户/公司永久删除接口；禁用用户、移除成员不能当作删除全部历史数据。

### 4.4 业务、后台任务与 Agent 的公司隔离

**需求：**仅保护页面或列表不够，修改资源 ID、关联 ID 或模型配置 ID 也不能跨公司访问。

**修改与文件：**`db/tenant-db.ts`、`db/business.ts`、`middleware/resource-input.ts`、`services/tenant-context.ts`，以及 generation、extraction、video-prompts、ffmpeg-merge、Agent context/tools 等调用链。项目、剧集、角色、场景、道具、分镜及关联表、素材、任务、视频合并、模型配置都受服务端公司上下文约束。

**效果与验证：**上下文来自会话和成员关系，不相信请求体 tenant_id；公司成员共享公司项目。平台管理员进入业务区也需要该公司的成员关系，不能默认返回全平台项目。任务保存/恢复公司上下文，按本公司模型调用；已接受的后台任务不依赖发起人持续登录。`tenant-server.test.ts` 覆盖两公司读改删、关联、配置 ID、任务、Agent 与权限失效；旧任务写回使用最新任务条件，避免覆盖更新结果。当前仍为单进程任务调度，不支持多后端副本。

前端 `utils/workspace-session.ts`、`useAuth.ts`、布局和认证插件清理公司切换状态并刷新同源标签页；`workspace-session.test.ts` 和服务器测试验证缓存/权限相关行为。没有新增项目级私密/共享细分权限。

### 4.5 媒体保护、模型设置与界面兼容

**需求：**不能只保护 API 而公开 static；普通成员不能查看真实 API Key，同时保留原版设置界面。

**修改与文件：**`utils/tenant-media.ts`、`services/media-signatures.ts`、`utils/storage.ts`、reference-audio/video-download 与访问中间件。新文件保存到 `static/tenants/<公司ID>/`，历史路径只归历史公司。普通媒体请求校验会话和归属；厂商需要 URL 时生成限定公司/文件/期限的 HMAC 链接，默认 30 分钟、上限 1 小时；Base64/multipart 调用保持原协议。

`routes/aiConfigs.ts` 与权限层对配置响应去除密钥，普通成员可使用但不能修改；平台提示词/技能/存储/更新仅平台管理员。`pages/settings.vue` 保留原版快捷配置、模板和布局，`models.vue` 兼容跳转，不用简化表单替换原设置页；`assets/management.css` 和中文角色名改善公司管理页面。共享提示词、技能和公共预设是平台级能力，不是每家公司一份私有副本。

**验证：**本地鉴权图片下载、跨公司文件拒绝、签名与路径限制、206/Range、Edge 实际播放及跳转已验证。签名是持有即授权的临时链接，不因成员移除立即撤销；不能当作永久公开地址。公网媒体播放、外部模型厂商访问素材仍无本轮通过证据。

### 4.6 SQLite 与 PostgreSQL 双驱动

**需求：**保留本地 SQLite，新增一种云端关系数据库，原同步 SQLite 查询不能直接当 PostgreSQL 执行。

**修改与文件：**`db/connection.ts`、`business.ts`、`index.ts`、`migrations/postgres-v1.ts`、`postgres-migrations.ts`，以及 auth、companies、settings、Agent、任务、媒体签名调用链。统一参数和结果，Promise 化调用，正确传递事务上下文；PostgreSQL 使用延迟外键/复合公司归属约束和事务级 advisory lock，SQLite 使用串行协调和 BEGIN IMMEDIATE。

**效果与验证：**`DB_DRIVER=sqlite|postgres` 显式选择，不支持 MySQL 运行驱动；不取消原权限和业务约束。`database-config.test.ts`、`tenant-server.test.ts`、`postgres-import.test.ts` 和 `scripts/test-databases.ts` 提供双库合成测试。已有记录 SQLite 7/7、PostgreSQL 2/2 通过；嵌套事务、多实例并发调度和云端高负载不在当前支持范围。

### 4.7 增量迁移与历史数据保留

**需求：**升级时不能删除历史项目、重置主键或把数据复制给所有新用户。

**修改与文件：**`auth-migrations.ts`（认证 v1）、`tenant-migrations.ts`（公司 v2），`postgres-migrations.ts` 及 `postgres-import.ts`，CLI 为 `scripts/auth-db.ts`、`tenant-db.ts`、`pg-db.ts`。历史业务和模型配置归入 `history-company`，主键与原媒体路径保留；PostgreSQL 目标按自己的迁移版本初始化，不盲目复制源迁移表。

导入只接受显式 SQLite 源、空 PostgreSQL 目标；只读打开源，事务保护导入，逐表/逐公司行数、主键、完整内容摘要和关联比较，重置自增序列，重复导入拒绝。必要密钥和密码哈希在数据库内部保留，报告不输出字段原值。迁移不会复制图片/视频文件，必须另行搬运。

**验证：**历史备份独立副本升级并导入本地 PostgreSQL，23 张表内容/主键及关联比对通过；详见[历史副本验收](cloud-database-acceptance.zh-CN.md)。该快照不是后来新增数据的完整记录。部署者另行确认本次实际历史库云端导入及 verify 成功，不能将早期快照默认当成最新部署数据。

### 4.8 Docker、HTTPS 与生产配置

**需求：**将开发服务转为单机 Linux HTTPS Demo，持久化数据，不公开数据库，不把真实配置打进镜像。

**修改与文件：**根 `Dockerfile`、`docker-compose.yml`、`.dockerignore`、`.gitignore`、`.gitattributes`，`docker/entrypoint.sh`、`runtime-env.cjs`、`deploy/Caddyfile`、`demo.env.example`、`init-secrets.sh`。固定 Node 22、PostgreSQL 16、Caddy；镜像构建前端静态页面和后端生产依赖，包含 FFmpeg、字体、gosu。将 tsx 移入生产依赖并保留锁定版本，不在启动时临时安装。

`services/public-origin.ts`、auth 路由与 index 正确处理 HTTPS Secure Cookie、可信 Origin/Host、CSRF 和受控代理限流；Caddy 代理覆盖来源 IP 头，保留 Cookie/Range，SPA 回退不吞 API/媒体 404。业务进程降权，应用根文件系统只读、tmpfs 临时目录，数据/媒体/可编辑工作区/证书持久化。没有 Watchtower 或自动更新，生产容器不挂 Docker Socket。

**验证：**完整 Linux/amd64 镜像、Compose 三服务、原生 SQLite 模块、FFmpeg/中文字体、HTTPS Cookie/CSRF、浏览器登录、视频 Range 及重建持久化通过。见 `scripts/docker-demo-acceptance.mjs`、`docker-demo-browser.mjs`、deployment 系列测试与[Docker 记录](docker-validation.zh-CN.md)。本地临时 CA 不等同公网证书；公网证书和登录结果来自本次部署者反馈。

### 4.9 备份、恢复和运维交付

**需求：**数据库迁出或容器更新后可验证恢复，不能把存在备份文件当作已恢复成功。

**修改与文件：**`deploy/backup.sh` 停止 app/proxy 后备份数据库、媒体/工作区、证书和私有配置，生成校验清单；`restore.sh` 拒绝覆盖既有项目，校验归档并事务恢复到新项目。`docker-deployment-ops.mjs` 和 `deploy/testing/Dockerfile.ops` 只供独立测试，不属于生产服务。更新回滚条件、离机保存要求和 Windows/Ubuntu 命令分别写入[部署手册](linux-https-demo.zh-CN.md)、[首次部署](aliyun-ubuntu-first-deploy.zh-CN.md)。

**验证：**合成数据的完整 Linux 备份恢复、25 张表摘要、恢复后管理员密码和媒体/工作区标记、重复目标拒绝覆盖以及 TTY 密码不回显均通过。临时测试控制器使用本机 Socket 运行脚本，结束即清理；生产配置没有该控制器。实际服务器备份已下载至 Windows，但本轮没有演练这份云端备份的恢复。

## 5. 运行入口与实际结果

### 本地入口

已有数据库必须先按备份和迁移文档确认版本，启动进程不自动迁移。使用已安装 Node 22，在两个终端分别运行：

```powershell
# 后端终端，从仓库根开始；默认本地 SQLite，确保该终端未遗留 DB_DRIVER=postgres。
Set-Location backend
npm.cmd run dev
# 前端终端，从仓库根开始。
Set-Location frontend
npm.cmd run dev
```

前端开发入口 `http://localhost:3013/login`，后端 `http://localhost:5679/api/v1/health`，前端代理 API 与 static。管理员初始化、增量迁移及备份参照 README 和数据库手册，不把导入命令作为日常启动命令。

### 云端入口与证据分级

公网演示地址：<https://aigcdrama.duckdns.org>，运行版本 `404db24` / `huobao-demo:demo-001`，目录 `/opt/huobao-drama`。不公布个人管理员账号或密码。

| 状态 | 具体内容 |
|---|---|
| 以往本地自动测试已通过 | 认证/公司隔离、双库合成回归、23 表历史副本比对、模型相关 19 项测试、前端静态构建/后端类型检查、Docker 三服务、HTTPS 本地 CA、媒体播放与 Range、25 表备份恢复、交互管理员初始化 |
| 部署者本轮确认 | 香港 ECS/Ubuntu 22.04/2 核 4 GB 部署；公网证书签发、浏览器登录及历史项目显示；SQLite → PostgreSQL 导入/比对；媒体/工作区复制；服务器备份并下载 Windows |
| 本轮仓库收尾 | 文档、提交关系、安全文件检查及合并发布；检查实际结果见本轮提交说明和最终交付汇报，不声称重新跑过全部历史测试 |
| 仍未有本轮云端证据 | 真实付费模型生成、厂商签名素材回访、手机访问、云端媒体播放/拖动、两公司公网交叉权限、真实备份恢复、压力与长期运行 |

本地与线上证据的详细来源分别在[数据库验收](cloud-database-acceptance.zh-CN.md)、[Docker 验收](docker-validation.zh-CN.md)和[实际部署记录](deployment-record.zh-CN.md)。其中早期“当前测试服务运行”等文字描述当时测试会话，不代表现在仍在监听该端口。

本轮已重新执行合成临时 SQLite 的认证、服务端边界、数据库配置、HTTPS/CSRF、公司约束及历史迁移测试，7/7 通过；没有使用实际数据库。本轮审查了待合并 109 个文件的最终内容及 157 个历史文件版本，未发现匹配的凭据或运行数据路径；模式扫描不是任意格式敏感内容的绝对保证。PostgreSQL、真实模型和完整 Docker 全栈沿用此前有记录的测试，不列作本轮重跑。

## 6. 遇到的问题与处理过程

| 问题现象 | 排查依据 | 实际处理及边界 |
|---|---|---|
| 依赖下载链接受私有 registry 影响 | `0b83231` 提交及 package-lock 公共链接检查 | 保留公开下载链接修订；不把开发者 .npmrc 或令牌带进镜像。继承 SDK 的 Zod peer 警告存在，不能说所有依赖告警均已消除 |
| 接口返回错误或状态不兼容 | `8ff2fc8` 的请求体/路由/状态差异 | 简化 Seedream 参数，适配兼容 `/videos`，增加文本诊断；保留纯文生视频限制，不推断所有 provider 都同协议 |
| 登录成功但代理后会话失败风险 | HTTPS 由 Caddy 终止，后端看到 HTTP | 使用配置的 PUBLIC_ORIGIN 决定 Secure Cookie 和 CSRF，前端同源代理带 Cookie；本地回归和部署者登录反馈分别验证 |
| 公司切换后仍显示上一家公司数据 | 组件状态、跨标签页和浏览器恢复缓存 | 会话切换后刷新并同步标签页；后端独立强制公司约束，不能只依赖前端清缓存 |
| 历史 SQLite 版本低于公司模式要求 | auth_migrations、显式版本检查 | 本地只升级测试副本，保留原文件/主键；目标使用 PostgreSQL 迁移和验证工具，拒绝覆盖非空目标 |
| Docker 在受限命令环境连接失败 | 沙箱 Docker 配置/管道权限与正常权限结果不同 | 正常权限下确认引擎可用；镜像 Hub 超时/EOF、APT 502 单独归为网络问题，HTTPS 源/有限重试后构建通过，不修改引擎安全设置 |
| Windows 高位端口被拒绝、docker cp 无法读 tmpfs | 专用 Compose 错误及挂载类型 | 测试脚本选空闲低位端口；tmpfs 视频通过 exec 二进制流读取，不通过 PowerShell 文本重定向 |
| SSH 环境、两套密钥和 dc 函数混淆 | PowerShell/Ubuntu/容器边界，手册函数定义 | 分环境文档；ECS 管理密钥与 GitHub 只读 Deploy Key 分开；重新 SSH 定义 dc，不安装同名计算器 |
| 导入容器权限、只读挂载 SQLite 失败 | node UID 1000、绑定挂载权限、WAL/共享内存条件 | root 复制到可写临时目录并转交 node，再运行只读 import/verify；部署者反馈成功，原备份不改，详细命令见部署手册 |
| Caddy 公网验证连接超时 | 部署者提供的安全组处置与签发结果 | 放行 TCP 80/443 后签发成功；不开放数据库或应用端口，不把登录成功推断成全部公网验收完成 |

## 7. 尚未解决的问题与功能限制

- 单机单实例，任务锁有进程内状态；不能直接横向扩容后端。2 核 4 GB 未做负载/容量证明。
- SQLite 和 PostgreSQL 无自动同步，无反向 PostgreSQL → SQLite 导出工具；旧 MySQL 代码不等于运行支持。
- 当前 Seedance 兼容接口为纯文生视频，参考素材未发送；不以保留的多模态 UI/结构测试声称参考生成可用。
- 公司成员共享公司资源，没有项目级权限；平台公共预设、全局提示词/技能并未变成公司私有副本。
- 用户支持禁用/恢复、公司支持创建与成员管理，没有永久删除用户/公司、完整组织生命周期或自动销毁数据功能。
- 注册无邮箱验证、找回密码或 MFA；管理员初始化需要部署者交互操作，不提供默认管理员或公开演示密码。
- 签名媒体链接在有效期内可被持有者访问；下载真实云端备份不代表已验证可恢复。
- 本轮不更新 ECS，合并 master 后服务器仍运行 `404db24`；后续更新需主动备份、核对差异和迁移、使用新镜像标签，不能假定推送即部署。
- Docker、本地双库和协议测试不能替代真实模型、公网隔离、移动端、长期运行和实际备份恢复验收。Electron 沿用原工程，未重新打包验收全部新增能力。

## 8. 个人感悟（供本人审核的初稿）

这次二次开发让我先学会区分“项目已经能做什么”和“我需要补什么”。火宝短剧已有完整创作流程，我没有必要重新实现分镜和素材管理。更需要补齐的是公司使用时的身份、权限、数据边界，以及把本机数据带到服务器的可靠路径。把原有能力和自己的修改分开写，也让我更容易判断哪些问题来自接口适配，哪些是新功能带来的变化。

模型接口让我体会到，名称相近的服务未必接受同一份请求。参数、路由和完成状态差一点就可能失败。通过查看实际请求构造和返回状态，我能缩小排查范围；但纯文生视频跑通，并不代表参考素材也已发送。这一点提醒我，界面上有选项、代码里有字段、真实请求有效，是三个需要分别确认的层次。

多用户改造最费心的地方是追踪资源如何流动。项目列表加一个公司条件远远不够，关联 ID、后台任务、模型配置和媒体路径都可能成为越界入口。我逐渐把“当前用户属于哪个公司”和“这个资源属于哪个公司”当成每条调用链都要回答的问题，也认识到平台管理员和公司负责人必须有清楚的权限分界。

数据迁移让我不敢再把“命令执行成功”作为唯一标准。账号、密码哈希、主键、公司归属和媒体文件都需要保留，而且数据库迁移不会顺带搬走视频。先保留源备份，再在副本和空目标上比较行数、主键、内容及关联，比遇到错误后直接清空重来更能帮助我理解问题所在。本地与云端是两份数据，也需要在交付时说清楚。

部署过程中，很多障碍来自执行环境和权限：PowerShell 与 Ubuntu 的命令不同，SSH 登录服务器与服务器拉取仓库使用不同密钥，Shell 函数不会随重新登录自动存在，容器的 node 用户也不等于宿主机 root。后来我更愿意先确认当前目录、进程用户、挂载方式和网络端口，再去改配置。这样能避免为了修复一个表象而引入更大的权限问题。

最后，我希望这份交付说明保留验证的边界。浏览器登录和看到历史项目是真实完成的进展，但它不能代替媒体播放、真实模型生成和备份恢复测试。把已完成与仍需确认的事项分开，不会削弱成果，反而让我和后续维护者知道下一步应该验证什么。以上是供我审核修改的初稿，不代表额外团队经历或未经记录的量化收益。
