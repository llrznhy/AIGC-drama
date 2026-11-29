# PostgreSQL 历史备份副本收尾验收

本轮以通用 PostgreSQL 16.10 为目标，与云厂商选择无关。原实际 SQLite、原备份、原媒体和实际运行配置均未修改；没有真实模型调用。

## 数据来源与迁移

- 使用原备份：`backups/tenant-20261129-210944`，其迁移记录为认证 v1。
- 独立副本：`tmp/history-cloud-20261129/source-copy.sqlite3`。只在副本执行公司迁移 v2，验证原业务行的值和主键不变。
- 新建本机 PostgreSQL 测试库：`huobao_history_20261129`，仅监听 `127.0.0.1:55442`。目标按独立 PostgreSQL v1 机制迁移，未复制 SQLite 版本记录。
- 23 张表的逐表、逐公司行数、主键及完整内容比较通过；所有延迟外键和公司关联校验通过。临时管理员清理后已再次执行完整比较，23 张表仍全部一致。
- 原备份数据库摘要、原备份媒体清单/字节摘要前后一致。媒体只来自该备份的副本，不使用实际运行媒体目录。

该备份位于公司迁移之前，因此不包含后来创建的公司和新增业务数据；本轮真实历史集只有一个历史业务公司。两个公司的交叉访问继续由合成数据回归覆盖，不能将本轮备份验收解读为覆盖备份之后的实际新增数据。

| 表 | SQLite 测试副本 | PostgreSQL | 主键/内容 |
|---|---:|---:|---|
| ai_service_configs | 4 | 4 | 一致 |
| ai_service_providers | 0 | 0 | 一致 |
| app_settings | 1 | 1 | 一致 |
| assets | 0 | 0 | 一致 |
| characters | 1 | 1 | 一致 |
| dramas | 1 | 1 | 一致 |
| episode_characters | 1 | 1 | 一致 |
| episode_props | 0 | 0 | 一致 |
| episode_scenes | 1 | 1 | 一致 |
| episodes | 1 | 1 | 一致 |
| props | 0 | 0 | 一致 |
| scenes | 1 | 1 | 一致 |
| storyboard_characters | 3 | 3 | 一致 |
| storyboard_props | 0 | 0 | 一致 |
| storyboards | 3 | 3 | 一致 |
| style_presets | 8 | 8 | 一致 |
| sys_task | 15 | 15 | 一致 |
| tenant_memberships | 3 | 3 | 一致 |
| tenants | 4 | 4 | 一致 |
| user_sessions | 0 | 0 | 一致 |
| users | 2 | 2 | 一致 |
| video_merges | 1 | 1 | 一致 |
| tenant_security | 1 | 1 | 一致 |

所有非空业务表及 4 条模型配置都归入 history-company。原有两个个人租户及其 owner 成员关系保留，未删除或改归属；另有等待加入系统租户。平台管理员 1 人、普通用户 1 人，均保持启用。历史公司平台管理员 owner 关系正确，普通用户不能通过个人 owner 身份进入历史业务区。

模型配置保留文本 2 条、图片 1 条、视频 1 条，全部为历史公司启用配置；原有必要密钥仅在数据库内部复制与比较，API 返回脱敏已验证，不在报告中输出。账号密码哈希同样只在完整内容比较中验证，不输出。

## HTTP 和真实浏览器结果

- 历史引用本地媒体 6 个，副本全部存在，缺失 0；全部 6 个授权下载与复制文件逐字节一致，未登录访问拒绝。
- 实际 Edge 无头浏览器使用仅在测试库创建的临时平台管理员，通过登录表单、HttpOnly Cookie、刷新会话保持、历史项目列表及详情、历史图片解码和视频元数据读取、退出及旧会话撤销验证。测试结束后删除临时管理员及会话。
- 原备份普通用户的测试会话不能读取历史项目或媒体；测试会话已删除。没有更改原有账号密码或平台角色。
- 模型配置响应不含真实密钥。生成、恢复、模型连接测试、Agent 提交等写入口返回 403；外部网络请求在后端另有硬性阻断。
- 自动任务恢复跳过，15 条历史任务的完整内容在启动和浏览器验收前后一致。
- 未读取原管理员密码，所以没有宣称已经验证本人输入原密码的登录；请按下方步骤手动确认。自动浏览器验证使用的是临时验收管理员，而非重设原管理员密码。

## 当前浏览器验收地址

打开 **http://127.0.0.1:15879/login**。独立后端代理在 15879，内部后端在 15880，两者仅监听本机。不要使用生产/开发服务的端口，也不要直接绕过代理访问内部端口。

1. 使用该备份时的管理员邮箱和密码登录。没有默认密码；原账号凭据保持备份内容，不在文档或日志中输出。
2. 首页应有 1 个历史项目；打开项目详情，检查 1 集、1 个角色、1 个场景、3 个分镜，以及图片和视频显示。
3. 刷新页面，应保留登录；在设置检查历史公司的 4 条模型配置可见且密钥不回显。不要点击生成或连接测试，验收代理会拒绝这些操作。
4. 退出后刷新或直接访问业务 API，应要求登录；用原普通用户登录应停留等待加入状态，不能进入历史业务区。
5. 反馈原管理员密码登录及页面显示结果即可，不要发送密码、Cookie 或密钥。

如果不记得备份时的管理员密码，可以仅在测试库通过现有 init-admin 交互命令创建自己的验收管理员；不要修改原账号或实际数据库。先设置下面的本机测试 POSTGRES_URL，再在 backend 执行 `node --import tsx scripts/pg-db.ts init-admin`，密码隐藏输入。

## 安全边界和服务管理

验收入口只允许 GET/HEAD 和登录、退出、切换公司；其余写请求全部拒绝。后端设置 HUOBAO_SKIP_TASK_RECOVERY=1，并在验收进程中禁止 fetch 及非测试数据库/内部代理的 Socket 外连。工作区、媒体、数据库均为独立副本，dotenv 指向不存在的测试文件。请保持 localhost-only；该模式不用于部署。

当前测试服务保留运行，便于浏览器手动验收。停止方式（仓库根 PowerShell）：

```powershell
Set-Location D:\aigc-project\huobao-drama
$testRoot = Join-Path $PWD 'tmp\history-cloud-20261129'
$acceptancePid = [int]([IO.File]::ReadAllText((Join-Path $testRoot 'backend.pid')))
$processInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$acceptancePid"
if ($processInfo -and $processInfo.CommandLine -like '*history-acceptance-server.ts*') {
  Stop-Process -Id $acceptancePid
}
& 'D:\PostgreSQL\bin\pg_ctl.exe' -D (Join-Path $testRoot 'pg-data') -m fast -w stop
```

需要重启同一测试环境时，先启动该测试集群，再在独立终端执行后端。不要把测试连接串写入实际 .env：

```powershell
Set-Location D:\aigc-project\huobao-drama
$env:PATH = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation;' + $env:PATH
$testRoot = Join-Path $PWD 'tmp\history-cloud-20261129'
& 'D:\PostgreSQL\bin\pg_ctl.exe' -D (Join-Path $testRoot 'pg-data') -l (Join-Path $testRoot 'pg-server.log') -o '-h 127.0.0.1 -p 55442' -w start
$env:POSTGRES_URL = 'postgresql://history_test:' + [IO.File]::ReadAllText((Join-Path $testRoot 'pg-password.txt')).Trim() + '@127.0.0.1:55442/huobao_history_20261129'
Set-Location backend
node --import tsx scripts/history-acceptance-server.ts $testRoot 15879
```

重启后的终端按 Ctrl+C 停止后端；backend.pid 仅记录最初启动进程，不用于强行结束其他进程。所有数据库、媒体、密码文件、浏览器配置和原始测试报告留在 Git 忽略的 tmp 中，不会提交。主操作说明见 [通用 PostgreSQL 操作文档](cloud-database.zh-CN.md)。

## 剩余限制

未连接实际云数据库，尚未验证云端 TLS、网络、容量、备份恢复或运行性能；云厂商未确定不是本地验收的阻碍。没有真实模型联调、Electron 新打包验收或多实例支持。实际运行 SQLite 未切换 PostgreSQL，备份之后的新增数据不在本轮历史副本中。本人手动输入原管理员密码的浏览器验收仍待确认。

收尾回归：SQLite 7/7、PostgreSQL 2/2、模型协议检查 19/19 通过；后端及新增验收脚本严格类型检查通过。前端本阶段未改动，沿用已通过的生产静态构建。
