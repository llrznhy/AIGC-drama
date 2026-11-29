# 第三阶段：SQLite / PostgreSQL 使用与验收

本阶段仅支持一个后端实例。以通用 PostgreSQL 为云端目标，不要求选择特定厂商；Neon 仅作为可选配置示例。实际运行 SQLite 和配置保持不变，历史验收仅使用备份的独立副本及本机测试库。

## 实现范围

- `DB_DRIVER` 缺省为 `sqlite`，也可显式设置为 `postgres`。PostgreSQL 只读取 `POSTGRES_URL`，不读取旧导入工具的 `DATABASE_URL`。连接失败、缺少迁移或初始化记录时启动失败，不回退到 SQLite。
- `src/db/connection.ts` 提供类型明确的异步查询、执行和事务接口。SQLite 使用单连接队列及 `BEGIN IMMEDIATE`；PostgreSQL 使用 `pg` 连接池（最多 8 个连接），事务绑定同一连接。两者均拒绝嵌套事务。
- `src/db/business.ts` 复用领域表的列定义与类型，统一生成参数化 SQL。查询、写入和连接查询自动约束当前公司；禁止客户端指定资源公司。认证、成员、业务、设置、Agent 上下文和媒体签名调用链已改为异步。
- 保留原来的注册等待加入公司、HttpOnly Cookie 会话、CSRF、限流、会话撤销、用户禁用、平台管理员与公司管理员权限区分及媒体保护。
- 成员移除/降权在事务中锁定公司并重新检查操作者权限及 owner 数量；平台管理员禁用使用独立事务锁。任务提交与资产完成回写共用公司任务锁，旧任务不能覆盖更新任务的结果。
- SQLite 继续使用既有认证 v1、公司 v2 增量迁移；本阶段没有需要改动 SQLite 表结构的新版本，启动不执行迁移。PostgreSQL 使用独立的 `postgres_migrations` 版本和校验和；v1 DDL 固化在 `src/db/migrations/postgres-v1.ts`，后续必须新增版本，不能修改 v1。
- PostgreSQL 使用复合外键约束公司及关联资源、不可变公司触发器、身份表外键与角色检查。布尔值保留 0/1 编码，时长支持小数，主键和计数使用 bigint；超出 JavaScript 安全整数范围的数据明确拒绝有损读取/导入。
- 文本、图片、视频的厂商协议未改动。Base64 参考素材保持原协议；需要远程 URL 的素材继续使用有限时、限定资源的签名链接，整个 static 目录仍不公开。

## 配置示例

以下仅为占位示例，不包含真实凭据。运行服务可以使用本地私有环境配置；管理 CLI 故意不自动加载 `.env`，必须主动设置当前进程的环境变量。

SQLite（默认本地运行）：

```dotenv
DB_DRIVER=sqlite
SQLITE_PATH=D:/aigc-project/huobao-drama/data/huobao.sqlite3
HUOBAO_DATA_DIR=D:/aigc-project/huobao-drama/data
STORAGE_PATH=D:/aigc-project/huobao-drama/data/static
```

PostgreSQL（仅后端使用连接串）：

```dotenv
DB_DRIVER=postgres
POSTGRES_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require
HUOBAO_DATA_DIR=D:/aigc-project/huobao-drama/data
STORAGE_PATH=D:/aigc-project/huobao-drama/data/static
```

代码默认 SQLite 路径为仓库根 `data/huobao.sqlite3`；媒体默认仓库根 `data/static`。`SQLITE_PATH`、`HUOBAO_DATA_DIR`、`STORAGE_PATH` 或 Electron 注入可覆盖默认值。PostgreSQL 不使用 SQLite 文件，但媒体仍由原后端文件系统提供。

**数据库迁移不会自动搬运任何图片、视频、音色、缩略图或其他本地文件。** 在同一台机器切换时保持媒体目录；更换服务器时另行复制整个媒体目录，保持 `static/...` 相对路径和 `static/tenants/<公司ID>/...` 结构，并配置新的 `STORAGE_PATH`。远程模型取素材仍需要可达的 `PUBLIC_BASE_URL`，仅数据库上云不会使本地地址可达。

## 本地自动测试

本机 Docker 可执行文件存在，但 Docker 引擎不可用；没有安装 Docker Desktop 或调整系统服务。发现已安装 PostgreSQL 16.10，因此使用原生独立测试集群，固定主版本 16，仅监听 127.0.0.1；随机测试密码不进入受 Git 跟踪文件。

在 Windows PowerShell 的仓库根执行：

```powershell
Set-Location D:\aigc-project\huobao-drama
$env:PATH = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation;' + $env:PATH
node --version

# 自动检查端口占用；空闲时创建独立临时集群及随机测试数据库。
# 不使用系统已有数据库；结束后删除本轮随机测试数据库并停止临时集群。
& .\backend\scripts\test-postgres.ps1 -PgBin 'D:\PostgreSQL\bin' -Port 55440
```

脚本兼容 Windows PowerShell 5，文件为 UTF-8 BOM。临时集群留在 Git 忽略的 `tmp/postgres-test-<随机ID>`，便于排查；随机密码文件在退出时移除，不自动递归删除目录。端口占用时指定其他空闲端口。不存在 PostgreSQL 时脚本明确停止，不自动安装。

如果已经主动准备了**独立本机测试集群**，也可以安全输入该集群的管理连接串后直接运行测试：

```powershell
Set-Location D:\aigc-project\huobao-drama\backend
$testSecret = Read-Host '独立测试集群连接串（127.0.0.1，数据库 postgres）' -AsSecureString
$env:POSTGRES_TEST_URL = [System.Net.NetworkCredential]::new('', $testSecret).Password
Remove-Variable testSecret
npm.cmd run test:databases
Remove-Item Env:POSTGRES_TEST_URL
```

测试程序拒绝非 `127.0.0.1` 或非 `/postgres` 管理库连接；只创建和删除自己生成的 `huobao_test_<随机ID>` 数据库，不清空现有库。未提供 PostgreSQL 测试连接时，完成 SQLite 测试后明确以失败状态报告 PostgreSQL 未验证，不会将其标为通过。

其他检查：

```powershell
Set-Location D:\aigc-project\huobao-drama\backend
npm.cmd run typecheck
node node_modules/typescript/bin/tsc -p tsconfig.validation.json
node --test tests/official-provider-adapters.test.mjs tests/seedance2-video-modes.test.mjs
Set-Location ..\frontend
node node_modules/nuxt/bin/nuxt.mjs generate --dotenv .auth-nonexistent-env
```

已实际通过：SQLite 认证、CSRF、日志、历史副本、查询/事务/签名、HTTP 租户和生成任务测试；PostgreSQL 的相同 HTTP 业务测试及独立导入测试；后端严格类型检查与新增脚本/测试类型检查；前端生产静态构建。

最终双数据库验收结果为 SQLite 7/7、PostgreSQL 2/2，另外模型适配与 Seedance 模式检查 19/19。修正了其中一个仍引用已不存在 MySQL 表结构文件的旧测试，使其检查现有 SQLite 和 PostgreSQL DDL，并确认迁移不会删除历史表。连接参数缺失、驱动无效和 PostgreSQL 连接失败不回退 SQLite 均已验证。PostgreSQL 全新环境的种子和管理员创建底层流程也已验证；没有通过自动化模拟终端隐藏输入密码。

HTTP 验收包括：注册及重复账号、错误密码、登录/退出后会话失效、等待加入公司、平台创建公司、成员管理、最后 owner 并发保护、普通成员不能修改配置/获取密钥、跨公司项目读改删与资源/模型关联拒绝、上传下载/图片/视频签名与归属、Agent 工具隔离、用户禁用/成员移除即时生效、按公司恢复任务、旧图片任务晚完成不能覆盖新结果。所有模型请求发往本机模拟服务。

## SQLite → PostgreSQL 的安全操作顺序

以下命令是供部署者后续主动执行的操作，本次未对实际环境执行。先完成临时测试。迁移期间停止写入，逐条检查退出码；任一步失败则停止，不继续切换。

### 1. 停止写入并备份

在各自前后端终端按 Ctrl+C，退出 Electron，停止媒体回填、Agent、任务恢复和其他可能写入同一库或媒体目录的进程。确保没有生成任务仍在运行。不要全局结束所有 Node 进程。

以下按代码默认本地目录给出；若你主动配置了其他目录，替换变量为自己的实际路径，不要在终端输出配置内容：

```powershell
Set-Location D:\aigc-project\huobao-drama
$env:PATH = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation;' + $env:PATH
$sourceDb = Join-Path $PWD 'data\huobao.sqlite3'
$mediaRoot = Join-Path $PWD 'data\static'
$backup = Join-Path 'D:\huobao-backups' (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Path $backup -ErrorAction Stop | Out-Null
$sourceBackup = Join-Path $backup 'huobao.sqlite3'
Push-Location backend
try {
  node --import tsx scripts/auth-db.ts backup $sourceDb $sourceBackup
  if ($LASTEXITCODE -ne 0) { throw '一致性备份失败，停止迁移' }
} finally { Pop-Location }
Copy-Item -LiteralPath $mediaRoot -Destination (Join-Path $backup 'static') -Recurse -ErrorAction Stop
New-Item -ItemType Directory -Path (Join-Path $backup 'config') | Out-Null
foreach ($relative in @('backend\.env', 'frontend\.env')) {
  if (Test-Path -LiteralPath $relative) {
    $name = $relative.Replace('\','-')
    Copy-Item -LiteralPath $relative -Destination (Join-Path $backup "config\$name") -ErrorAction Stop
  }
}
```

备份包含账号哈希及模型密钥，只保存在部署者可访问的位置，不上传仓库或公开分享。不要用正在写入的 SQLite 主文件普通复制替代一致性备份。

### 2. 准备全新空 PostgreSQL 并输入连接串

目标应用数据库必须是新建空库，不能指向已有数据的数据库。仅迁移结构不会创建业务账号。输入连接串不会写入 PowerShell 命令历史：

```powershell
Set-Location D:\aigc-project\huobao-drama\backend
$pgSecret = Read-Host '目标全新空 PostgreSQL 的直连连接串' -AsSecureString
$env:POSTGRES_URL = [System.Net.NetworkCredential]::new('', $pgSecret).Password
Remove-Variable pgSecret
node --import tsx scripts/pg-db.ts migrate
if ($LASTEXITCODE -ne 0) { throw '结构迁移失败' }
```

### 3. 显式导入并校验

继续使用第一步的 `$sourceBackup`，保持服务停止，**不要先执行 `init-empty`**：

```powershell
node --import tsx scripts/pg-db.ts import $sourceBackup
if ($LASTEXITCODE -ne 0) { throw '导入失败，不切换环境' }
node --import tsx scripts/pg-db.ts verify $sourceBackup
if ($LASTEXITCODE -ne 0) { throw '校验失败，不切换环境' }
```

源库只读并使用读取事务。目标所有应用表（含身份与媒体签名安全表）必须为空；未知非空源表或未映射字段拒绝导入，不能静默遗漏。导入保留主键、原公司、用户密码哈希、会话哈希、配置和必要密钥，数据全部在一个事务内写入；延迟外键校验失败则全量回滚。逐表主键和完整内容摘要只用于内部比较，不输出字段或密钥；报告包含逐表行数、逐公司行数和匹配结果。目标迁移记录独立生成，不复制源迁移表。

导入完成在同一事务内调整 identity 序列，继续新增记录不会与历史主键冲突。重复执行 `import` 会拒绝非空目标；`verify` 是独立校验命令，只在源和目标尚未产生新写入时要求内容完全相同。若源历史数据存在孤儿关联，先在副本查清并制定修复方案，本工具不会删除、改归属或跳过这些数据来强行迁移。

### 4. 初始化账号（仅全新无历史数据的环境）

如果刚完成 SQLite 导入，使用迁入的管理员账号登录，无须重复初始化。

仅当明确要创建**全新空环境且不导入历史数据**时：

```powershell
node --import tsx scripts/pg-db.ts init-empty
if ($LASTEXITCODE -ne 0) { throw '空环境初始化失败' }
node --import tsx scripts/pg-db.ts init-admin
if ($LASTEXITCODE -ne 0) { throw '管理员初始化失败' }
```

管理员邮箱由部署者交互输入，没有默认管理员邮箱；密码两次隐藏输入，不放命令行参数，不自动提权首个注册用户。

### 5. 切换和启动

在持有目标 `POSTGRES_URL` 的后端 PowerShell 中：

```powershell
$env:DB_DRIVER = 'postgres'
# 同机切换保留原 HUOBAO_DATA_DIR / STORAGE_PATH；不要清理原 SQLite 或媒体。
npm.cmd run dev
```

另开终端启动前端：

```powershell
Set-Location D:\aigc-project\huobao-drama\frontend
$env:PATH = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation;' + $env:PATH
npm.cmd run dev
```

保持前端运行，另开一个 PowerShell 打开页面：

```powershell
Start-Process 'http://localhost:3013/login'
```

前后端 Cookie、Nuxt 代理和路由不因数据库选择变化。后端只能运行一个实例。

### 6. 浏览器验收与回退

先暂停业务开放。用迁入管理员确认历史公司项目、模型配置状态和媒体；用两个普通账号确认各公司项目与媒体隔离、普通成员不可查看密钥/管理配置；切换公司并刷新检查显示；移除成员、禁用用户、退出后检查旧会话拒绝。不要在验证数据库适配时调用真实模型；自动验收已提供模拟服务。

允许正式切换的条件：所有导入报告一致、无孤儿、序列新增通过、历史媒体完整、身份与权限行为通过、任务状态与归属正确。所选 PostgreSQL 服务的 TLS、网络和性能须另外验收，具体云厂商不影响本地验收结论。

失败且 PostgreSQL **尚未接受新业务写入**时，停止后端，保留失败目标供检查，设置 `DB_DRIVER=sqlite` 并指回原 `SQLITE_PATH`，保持原媒体目录，重新启动。原 SQLite 未被导入工具修改，无须反向导入。

```powershell
# 先在运行的后端按 Ctrl+C
$env:DB_DRIVER = 'sqlite'
$env:SQLITE_PATH = 'D:\aigc-project\huobao-drama\data\huobao.sqlite3'
Remove-Item Env:POSTGRES_URL -ErrorAction SilentlyContinue
npm.cmd run dev
```

如果 PostgreSQL 已接受新账号、项目或任务写入，不能直接切回旧 SQLite，否则会丢失这些新增内容的可见性。应立即停写、备份两端及媒体，制定增量回迁/对账方案。本阶段不提供 PostgreSQL → SQLite 的自动反向迁移。

## 通用 PostgreSQL 云端准备与验收

无需先选择 Neon 或开通任何云服务即可完成本地验收。部署者后续选择任意兼容 PostgreSQL 16 的托管服务或自建服务器，准备独立空数据库、主机名、端口、数据库名、具备建表/索引/触发器权限的角色，以及私有连接密码。按服务要求启用 TLS，并确认后端到数据库的网络可达；需要专用 CA 时先正确安装或配置受信任证书，不关闭证书校验。

无论厂商如何选择，均使用 POSTGRES_URL 和同一套 migrate → import → verify → DB_DRIVER=postgres 流程，保持单后端实例。云端验收检查实际服务的 TLS、权限、连接延迟、重连、备份恢复及资源额度；本轮本地验收不依赖云账号，也不声称云端已验证。数据库迁移不包括媒体文件搬迁。

## 可选示例：Neon（不是验收前提）

1. 在 Neon Console 使用免费计划创建独立项目，选择靠近后端的区域；为保持已验证主版本，选择 PostgreSQL 16（若控制台不提供此版本，先对目标版本另做测试）。不要启用 Neon Auth 来替换本项目账号体系。
2. 选择专用空数据库、分支、角色和 Compute；新项目默认数据库也必须确认没有应用数据。先核对免费额度能容纳数据库和网络传输，不假设媒体可存入 PostgreSQL。
3. 点击 **Connect**，选择对应 Branch / Database / Role；关闭 **Connection pooling**，复制直连连接串。保留控制台提供的 TLS 参数（至少 `sslmode=require`，提供 `channel_binding=require` 时保留）。本阶段单实例迁移与运行均先使用直连，程序已有最多 8 连接的池。
4. 在自己后端终端通过上面的隐藏输入方式设置 **`POSTGRES_URL`**，不要使用示例文档常见的 `DATABASE_URL`。连接串不进前端、不放脚本参数、不提交 Git。不要通过禁用证书校验绕过 TLS 错误。
5. 先备份、停写，依次执行 `pg-db migrate`、`import`、`verify`。仅云端全新无历史环境才执行 `init-empty` / `init-admin`。
6. 保留本地媒体目录运行后端，设置 `DB_DRIVER=postgres`，按上一节进行浏览器验收。未来迁移服务器还需另行复制媒体、检查外部素材 URL 可达性；本次没有部署公网服务。

控制台步骤已核对 [Neon 连接文档](https://neon.com/docs/get-started/connect-neon)、[连接池文档](https://neon.com/docs/connect/connection-pooling) 和 [项目管理文档](https://neon.com/docs/manage/projects)。本次未创建 Neon 项目或连接实际 Neon，未验证真实云端 TLS、休眠唤醒、网络延迟及额度行为。

## 验证边界

自动回归使用临时 SQLite、隔离 PostgreSQL 16.10 和合成历史数据；本轮历史备份副本验收结果单独记录在下方。未输出真实模型密钥或密码哈希，未重新进行 Electron 打包验收、真实模型厂商联调或实际云端验收。没有多实例任务调度或高可用支持；测试通过不代表这些项目已验证。

## 本轮真实历史备份副本验收

见 [PostgreSQL 历史备份副本收尾验收](cloud-database-acceptance.zh-CN.md)：记录备份版本、23 张表及公司归属校验、真实浏览器结果、独立验收地址和停止/重启命令。Neon 不作为该验收的前提。
