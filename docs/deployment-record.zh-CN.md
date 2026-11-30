# 实际云端部署与排错记录

本记录依据部署者在本轮提供的事实、仓库 `404db24` 的部署文件和此前本地测试记录整理。本轮没有连接服务器、读取在线日志或数据库，也没有调用演示站点验证；“部署者确认”和“本地自动验收”分别记录，不互相替代。

## 部署现状

| 项目 | 已提供的部署事实 |
|---|---|
| 服务器 | 阿里云中国香港 ECS，Ubuntu 22.04，2 核、4 GB |
| 服务器项目目录 | `/opt/huobao-drama` |
| 运行代码 | `404db24`（完整提交 `404db24eef5cb0f667722d60e19a8065674cdc80`） |
| 应用镜像 | `huobao-demo:demo-001` |
| 服务结构 | Docker Compose：应用、PostgreSQL、Caddy |
| 公网入口 | <https://aigcdrama.duckdns.org> |
| 数据搬迁 | SQLite 历史数据已导入 PostgreSQL，导入及比对校验通过；媒体和工作区文件已复制 |
| 访问确认 | 公网 HTTPS 证书签发成功；浏览器登录成功，显示历史项目 |
| 备份确认 | 服务器备份已运行，成功下载至 Windows `D:\huobao-cloud-backups\huobao-backups` |

公网地址不是无权限演示账号入口：不公布个人管理员邮箱或密码，注册后仍须由管理员分配公司。仓库 master 后续合并的交付文档版本与服务器运行版本分别记录；服务器不自动拉取，也不随本轮推送更新。

Compose 文件固定 PostgreSQL `16.16-bookworm`、Caddy `2.11.9-alpine`，Dockerfile 固定 Node `22.23.5-bookworm-slim`。这是代码配置依据，不代表本轮在线读取了镜像 ID 或运行版本。

## 路径与命令的代码依据

- 宿主机 `/opt/huobao-drama` 是代码/私有部署配置目录，不是数据库数据文件目录。
- 默认 Compose 卷名前缀为 `huobao-demo_`：`postgres-data` 挂到 `/var/lib/postgresql/data`；`app-data` 挂到 `/app/data`，包含 `static/` 和 `workspace/`；`caddy-data` 挂到 `/data`；`caddy-config` 挂到 `/config`。实际改用 `-p` 时卷名前缀随项目名变化，不假定服务器卷的物理绝对路径。
- `docker/entrypoint.sh` 创建持久化目录，首次复制模板，调用 `docker/runtime-env.cjs` 读取 secret 并通过 gosu 降权为 node。数据库密码不作为命令参数传递。
- `backend/scripts/pg-db.ts` 提供 `migrate / init-empty / init-admin / import / verify`，没有 `sync` 命令。import 读取 SQLite 副本、事务导入空目标、校验行数/主键/内容/归属/关联并重置序列；verify 不导入数据，要求目标仍与源一致。
- `deploy/backup.sh` 输出 `database.dump`、`app-data.tar`、`caddy-data.tar`、`demo.env`、`postgres_password`、`commit.txt`、`app-image-id.txt`、`SHA256SUMS`。包含密码和模型配置的备份是私有材料，不放进 Git。
- `deploy/restore.sh` 仅恢复到全新 `huobao-restore-*` 项目，校验归档摘要，单事务 pg_restore 后恢复媒体/工作区及证书数据；不启动应用/代理。`caddy-config` 不单独归档，静态代理配置来自已记录的代码版本。

## 实际问题与解决

### 1. 命令执行环境混淆

现象：Windows PowerShell、Ubuntu SSH 终端和容器内命令混用，路径、变量及工具提示容易误导。

Windows 使用 `D:\...`、`$env:变量`、`scp/ssh`；Ubuntu 使用 `/opt/...`、`export`、`sh`、Docker Compose。运行 `hostname`、`pwd` 可以辨认当前 Ubuntu Shell；看到 `PS D:\...>` 仍是本机。`dc run ... app <命令>` 从 Ubuntu 发起，但 `<命令>` 在容器中运行。部署命令已按[首次部署手册](aliyun-ubuntu-first-deploy.zh-CN.md)分开，不能把 PowerShell 的反引号换行原样粘进 sh。

### 2. SSH 密钥是两套

本机登录 ECS 的密钥证明“我可以管理这台服务器”，用于 Windows 的 `ssh/scp -i`；ECS 拉取 GitHub 的 Deploy Key 证明“这台服务器可以读取此仓库”，私钥保留在 ECS `/root/.ssh/huobao_deploy`，公钥添加到仓库 Deploy keys，保持只读。

二者不互相替代，也不把 ECS 管理私钥复制进项目。首次 GitHub 连接应核对官方主机指纹；拉取地址使用 `git@github.com:llrznhy/AIGC-drama.git`，不含令牌。

### 3. `dc` 不是待安装的 Docker 工具

`dc` 是手册为当前 Shell 定义的函数。重新 SSH 或 `sudo -i` 后不会自动保留，Ubuntu 的同名 `dc` 软件包是计算器，与 Compose 无关。每个新终端重新执行：

```sh
cd /opt/huobao-drama
dc() { docker compose --env-file deploy/demo.env -f docker-compose.yml "$@"; }
type dc
dc ps
```

不要执行 `apt install dc` 来解决函数缺失。恢复项目还需要在相应命令中指定正确 `-p`，不能误操作默认项目。

### 4. 导入时的容器用户权限

部署者确认曾遇到权限问题。代码能确认默认业务命令最终运行于 node（UID 1000），只读绑定挂载不会取消宿主文件的权限限制；root 可读不意味着 UID 1000 可读。没有保留现场 stat/错误日志，本记录不臆断当时的具体属主和权限数字。

处理方式是让 root 辅助容器读取备份、复制到临时目录并 `chown node:node`，再调用原入口降权导入。不是改为长期 root 运行应用，也不是给所有文件 chmod 777。可用 `id` 和 `stat` 排查权限，不需要 cat 数据库密码或私钥。

### 5. 只读挂载下 SQLite 打开失败

部署者确认：直接读取只读挂载失败，复制到容器可写临时目录后 import 与 verify 成功。代码中 importer 使用 `better-sqlite3` 的 `readonly: true` 和 `query_only=ON`；这只禁止业务写入，并不能保证 WAL/共享内存文件的访问在任意只读目录下成功。读取 WAL 模式库可能依赖同目录 `-wal/-shm` 的状态、权限和 SQLite 版本；不能简单断言“SQLite 只读模式必然不支持只读挂载”。

可重复执行的修订流程见[部署手册 4B](linux-https-demo.zh-CN.md#4b-搬迁现有运行数据与-4a-二选一)：只读挂载一致性源备份，root 复制主文件及存在的配套文件到 `/tmp/huobao-import`，将副本交给 node，在同一临时容器中执行 import 和 verify。原 SQLite 和原备份不变。目标须先迁移且为空；有业务写入后不能再拿旧源逐行校验，也不能再次导入覆盖。

### 6. 公网证书签发超时

部署者确认：证书验证曾因连接超时失败，放行阿里云安全组 TCP 80、443 后成功。Caddy 自动 HTTPS 需要公网验证链路可达；域名解析正确不等于安全组已经放行。

排查顺序为 DNS → ECS 公网 IP → 安全组 → 主机防火墙 → 80/443 端口占用 → Caddy 状态。只开放代理所需端口，PostgreSQL 5432 和应用 5679 不发布公网；不能靠公开数据库或绕过 HTTPS 修复证书。日志排查不要打印 Cookie、连接串或签名 URL。

## 备份已完成，不等于云端恢复已验收

服务器执行备份并下载到 Windows 是部署者提供的事实；本轮未读取本地备份内容、未连接服务器核对校验和，也没有恢复线上备份。此前独立合成测试环境已验证完整备份恢复和 25 张表摘要一致，见[Docker 验收](docker-validation.zh-CN.md)，不能据此宣称这份云端备份已经恢复成功。

`backup.sh` 完成后保持 app/proxy 停止。未来再次备份时要在成功后主动决定是否 `dc up -d --wait app proxy`，本轮不执行。Windows 下载备份使用 scp，不用文本重定向下载二进制 dump；备份目录含私有文件，应限制本机访问并另做安全离机保管。

## 仍需本人确认

- 公网两家公司交叉访问、普通成员权限、禁用用户/移除成员后的旧会话拒绝；本地已覆盖，公网尚无本轮证据。
- 公网刷新会话、退出撤销、图片查看、视频播放和拖动、手机/不同浏览器访问；不能由“历史项目列表出现”推断通过。
- 文本/图片/视频真实生成及厂商访问签名素材；本轮没有付费请求，当前 Seedance 兼容适配仍是纯文生视频。
- 对下载的具体备份检查摘要、在全新隔离项目演练恢复并确认账号/项目/媒体可用；不在运行数据库上试恢复。
- 系统盘占用、并发性能、长期任务恢复策略及历史新增数据一致性。2 核 4 GB 演示运行不代表生产负载验证。
