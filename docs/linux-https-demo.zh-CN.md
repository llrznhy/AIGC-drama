# 单台 Linux 服务器 HTTPS Demo 部署

实际部署结果与排错见[云端部署记录](deployment-record.zh-CN.md)，整体改造和交付边界见[中文项目交付说明](project-delivery.zh-CN.md)。本手册提供操作方法，检查清单不等同于所有项目均已实际验收。

本方案只运行应用（Nuxt 静态页面＋Hono）、PostgreSQL、Caddy 三个服务，保持单应用实例。没有 Redis、对象存储、Watchtower、Docker Socket 挂载或自动升级。部署代码位于 `feature/deployment` 分支；服务器应获取该分支并记录部署 commit，不能直接克隆旧 `feature/cloud-database` 分支就期待有这套配置。

当前目标为阿里云香港 Ubuntu 22.04、2 核 4 GiB、40 GiB 系统盘，预装 Docker。首次部署按[针对该服务器的分步命令](aliyun-ubuntu-first-deploy.zh-CN.md)执行，区分 Windows 与 Ubuntu；优先本地构建 Linux/amd64 镜像后传输，减少服务器构建内存峰值。小规格只用于低并发 Demo，媒体生成会占用 CPU 和磁盘，不承诺负载或高可用能力。

## 1. 连接服务器与安装工具

以下均是供你后续主动执行的命令；本次未连接服务器。先从本机终端连接，替换服务器 IP 和云厂商提供的 SSH 用户：

```sh
ssh ubuntu@SERVER_IP
sudo -i
apt-get update
apt-get install -y ca-certificates curl git openssl nano
```

如服务器已安装 Docker，先运行 `docker version`、`docker compose version`，确认 Engine 和 Compose 插件正常，不要重复安装或清理已有容器。

下面的安装段仅供**未安装 Docker 的其他全新 Ubuntu**参考。本次服务器已预装 Docker，应跳过，不要重装。若缺少 Compose/Buildx，先核对现有包来源，按 [Docker 官方安装说明](https://docs.docker.com/engine/install/ubuntu/)补齐对应插件，再继续部署：

```sh
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
docker version
docker compose version
```

初次验收先使用直接解析到服务器的 DNS，不额外接 CDN 代理。云防火墙仅需开放你的 SSH 端口、TCP 80、TCP 443；UDP 443 用于可选 HTTP/3。不要开放 5432 或 5679。检查 `ss -lntp`，若 80/443 已被其他网站使用，应先自行协调，不能直接停止别人的服务。配置主机防火墙前先放行实际 SSH 端口，避免断开管理连接。

为单个域名（例如 `demo.your-company.com`）设置 A 记录到服务器公网 IPv4；若添加 AAAA，必须确保 IPv6 同样可达。域名不包含 `https://`、路径、通配符或端口。[Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)会处理证书与 HTTP 跳转；DNS 及 80/443 可达是公网证书签发的前提。

## 2. 获取私有仓库代码

在服务器生成专用只读 Deploy Key，按提示设置口令，不把私钥复制进项目：

```sh
mkdir -p /root/.ssh
chmod 700 /root/.ssh
ssh-keygen -t ed25519 -f /root/.ssh/huobao_deploy -C huobao-demo-readonly
cat /root/.ssh/huobao_deploy.pub
```

只把 `.pub` 公钥添加到 GitHub 私有仓库 Settings → Deploy keys，**不勾选 Allow write access**，保持只读，见 [GitHub Deploy keys](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)。首次连接 GitHub 时按[官方主机密钥指纹](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints)核对，不能关闭主机校验或盲目信任 ssh-keyscan。不要把 PAT/密码写入 Git URL。

```sh
export GIT_SSH_COMMAND='ssh -i /root/.ssh/huobao_deploy -o IdentitiesOnly=yes'
mkdir -p /opt
# 获取已审核的部署功能分支，不合并主分支。
git clone --branch feature/deployment git@github.com:llrznhy/AIGC-drama.git /opt/huobao-drama
cd /opt/huobao-drama
git status --short
git rev-parse HEAD
```

正式验收时记录部署 commit，最好发布不可变版本标签。不要在服务器执行 `git reset --hard` 清理不明改动，也不要在未审核的工作区直接拉取更新。

## 3. 私有配置、镜像与持久化

```sh
cd /opt/huobao-drama
umask 077
cp deploy/demo.env.example deploy/demo.env
nano deploy/demo.env
sh deploy/init-secrets.sh
```

修改域名、证书邮箱和每次发布独有的镜像标签，例如：

```dotenv
DEMO_DOMAIN=demo.your-company.com
ACME_EMAIL=operator@your-company.com
APP_IMAGE=huobao-demo:demo-001
APP_VERSION=demo-001
SKIP_TASK_RECOVERY=1
```

`deploy/demo.env` 只保存非敏感部署参数；数据库密码是 `deploy/secrets/postgres_password` 私有文件（生成器不输出密码，且拒绝覆盖已有文件）。两个目录均被 Git 和 Docker 构建上下文排除。不要用带真实密码的 `POSTGRES_URL` 构建参数，也不要把模型密钥放到前端变量中。

镜像固定 Node **22.23.5**；PostgreSQL **16.16-bookworm** 延续已验证的 16 主版本；Caddy **2.11.9-alpine**。版本依据 [Node 发布记录](https://nodejs.org/en/blog/release/v22.23.5)、[PostgreSQL 16.16 发布记录](https://www.postgresql.org/docs/release/16.16/)及官方镜像列表。后续补丁需审核后显式修改版本、重建并验收，不使用 `latest` 自动更新。

定义本终端的 Compose 快捷函数；新 SSH 终端要重新定义：

```sh
dc() { docker compose --env-file deploy/demo.env -f docker-compose.yml "$@"; }
dc config --quiet
dc build --pull app
```

镜像包含系统 FFmpeg/FFprobe、Fontconfig、Noto CJK 和 DejaVu 字体。前端执行 `nuxt generate`；后端执行类型检查后移除开发依赖，`tsx` 是锁定的生产依赖。生产启动为 `node --import tsx src/index.ts`，没有 watch/dev server。入口读取 secret 后降权到 node，文件系统只读，只有数据卷与临时目录可写。

持久化卷如下（默认前缀 `huobao-demo_`）：

| 卷 | 内容 |
|---|---|
| postgres-data | 账号、会话、公司、模型配置、业务数据及数据库迁移记录 |
| app-data | `/app/data/static` 媒体及 `/app/data/workspace` 可编辑提示词/技能 |
| caddy-data | HTTPS 证书、CA 账号及相关私有材料 |
| caddy-config | Caddy 配置运行状态 |

工作区只在首次初始化填入模板，之后编辑和删除都保留；重建容器不会覆盖你的修改。不要执行 `docker compose down -v` 或随意清理这些卷。

## 4A. 首次创建全新空 Demo

先只启动数据库，**不要先启动 app 或 proxy**：

```sh
dc up -d --wait db
dc run --rm --no-deps app node --import tsx scripts/pg-db.ts migrate
dc run --rm --no-deps app node --import tsx scripts/pg-db.ts init-empty
dc run --rm --no-deps app node --import tsx scripts/pg-db.ts init-admin
```

管理员邮箱和两次密码由部署者交互输入，密码不回显；此命令需要交互终端，不加 `-T`，不用命令行密码参数。首个公开注册用户不会自动成为平台管理员。随后跳到第 5 节。

## 4B. 搬迁现有运行数据（与 4A 二选一）

**原来的 `backups/tenant-20261129-210944` 只用于历史验收，不能默认当作最新部署数据。** 正式搬迁前必须停止当前前后端、Electron、Agent、回填和其他写入进程，等待或明确处理正在执行的生成任务，再重新做一致性备份；同时备份当前媒体及可编辑工作区，否则会遗漏备份后新增账号、公司、项目和素材。

Windows 本机 PowerShell 示例（路径是代码默认值，配置过自定义目录时必须替换）：

```powershell
Set-Location D:\aigc-project\huobao-drama
$env:PATH = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation;' + $env:PATH
$sourceDb = Join-Path $PWD 'data\huobao.sqlite3'
$media = Join-Path $PWD 'data\static'
$workspace = Join-Path $PWD 'backend\workspace'
$releaseBackup = Join-Path 'D:\huobao-release-backups' (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Path $releaseBackup -ErrorAction Stop | Out-Null
Push-Location backend
try {
  node --import tsx scripts/auth-db.ts backup $sourceDb (Join-Path $releaseBackup 'huobao.sqlite3')
  if ($LASTEXITCODE -ne 0) { throw '备份失败，停止搬迁' }
} finally { Pop-Location }
Copy-Item -LiteralPath $media -Destination (Join-Path $releaseBackup 'static') -Recurse -ErrorAction Stop
Copy-Item -LiteralPath $workspace -Destination (Join-Path $releaseBackup 'workspace') -Recurse -ErrorAction Stop
```

该备份包含真实账号哈希及模型密钥，私下保管，通过 SSH/SCP 上传。保持原库和原备份不变，只上传新备份的独立副本。服务器创建 `deploy/transfer` 后，可从本机执行：

```powershell
scp -r "$releaseBackup/." ubuntu@SERVER_IP:/home/ubuntu/huobao-transfer/
```

服务器把这份传输副本移到私有目录（替换 SSH 用户目录），不要移动或删除原机文件：

```sh
cd /opt/huobao-drama
mkdir -p deploy/transfer
cp -a /home/ubuntu/huobao-transfer/. deploy/transfer/
chmod -R go-rwx deploy/transfer
dc up -d --wait db
dc run --rm --no-deps app node --import tsx scripts/pg-db.ts migrate
# 只读挂载保留源文件；用 root 复制后，实际导入仍由入口降权到 node。
# 同一个临时容器中完成导入和比对，退出后临时副本自动移除。
dc run --rm --no-deps --user root --entrypoint /bin/sh -v "$PWD/deploy/transfer:/transfer:ro" app -ec '
  mkdir -p /tmp/huobao-import
  cp /transfer/huobao.sqlite3 /tmp/huobao-import/huobao.sqlite3
  for suffix in -wal -shm; do
    if [ -f "/transfer/huobao.sqlite3$suffix" ]; then
      cp "/transfer/huobao.sqlite3$suffix" "/tmp/huobao-import/huobao.sqlite3$suffix"
    fi
  done
  chown -R node:node /tmp/huobao-import
  /app/entrypoint.sh node --import tsx scripts/pg-db.ts import /tmp/huobao-import/huobao.sqlite3
  /app/entrypoint.sh node --import tsx scripts/pg-db.ts verify /tmp/huobao-import/huobao.sqlite3
'
```

源必须是已经停写并完成一致性备份的文件，不能随意拼接运行库及不同时刻的 WAL。入口最终以 UID 1000 的 node 用户运行，宿主文件若仅 root 可读则不能由该用户直接导入；SQLite 的 WAL/共享内存访问还可能要求同目录可写。即使 importer 使用 `readonly: true`，也不保证任意只读挂载可打开 WAL 库。上面的 root 辅助容器只复制到可写 tmpfs 并转交所有权，实际 import/verify 仍以只读方式读取副本，不修改挂载的原备份。不要通过放宽整个数据目录权限解决问题。`verify` 要在目标尚未开放写入时执行，业务新增后不能再要求与旧源逐行一致。

目标必须是新建空库；**不要执行 init-empty**。导入读取源副本的迁移版本，要求当前认证 v1＋公司 v2。若仍是 v1，先停下核对是否选错旧备份；如确需升级，只在另一份测试副本执行既有 `tenant-db migrate`，不得升级原库或原备份。主键、公司归属、账号哈希、必要密钥、业务关联由工具保留，失败整体回滚，不能跳过错误或清空旧库来绕过校验。

校验报告全通过后，另行复制媒体和工作区到卷。数据库导入**不会自动搬运文件**。此时 app/proxy 尚未开放，不会覆盖线上编辑：

```sh
dc run --rm --no-deps --user root --entrypoint /bin/sh -v "$PWD/deploy/transfer:/transfer:ro" app -ec '
  mkdir -p /app/data/static /app/data/workspace
  cp -a /transfer/static/. /app/data/static/
  cp -a /transfer/workspace/. /app/data/workspace/
  chown -R node:node /app/data
'
```

使用迁入的管理员账号，不再重复 init-admin。若旧备份不含该密码，仍可主动运行交互 init-admin 创建额外平台管理员，不能把普通注册账号默认提权。媒体相对路径须保持 `static/...` 和公司 ID 目录结构；旧绝对域名链接需要单独核对，不自动批量改写历史字段。

首次保持 `SKIP_TASK_RECOVERY=1`，避免开机自动恢复历史厂商任务；这不会阻止用户新提交生成任务。核对历史厂商任务与费用状态后，部署者才能决定是否改为 0 并重启。不要用真实模型连接测试代替部署验收。

## 5. 启动与 HTTPS 验收

```sh
dc up -d --wait app
dc up -d --wait proxy
dc ps
dc logs --tail 100 app proxy
```

打开 `https://你的域名/login`。验证公网证书被浏览器信任、HTTP 自动跳转 HTTPS、管理员登录并刷新保持会话、项目详情深链接刷新正常、图片和视频拖动播放正常、普通账号等待加入公司、退出后业务与媒体访问被拦截。再用两家公司账号确认隔离，检查普通成员不能管理成员或修改模型配置。首次 Demo 不必调用任何真实模型。

Cookie 使用 HttpOnly/SameSite=Lax/Secure。CSRF 只接受配置的公网 Origin 和对应 Host，不从客户端 `X-Forwarded-Proto` 推导信任；开发 localhost 白名单在配置公网 Origin 后不再生效。Caddy 覆盖客户端 IP 头，应用只在受控代理模式用于限流。**不能给 app 增加发布端口**，否则会破坏此信任边界。Caddy 的默认转发行为及覆盖规则见 [官方 reverse_proxy 文档](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)。

所有 `/api/` 和 `/static/` 请求均经过后端鉴权，不在代理直接公开媒体目录。Range/Cookie/Set-Cookie 保留，Agent 响应不缓冲；未知 API 和缺失媒体返回 404，只有前端路由回退 SPA。代理不启用访问日志，并过滤错误日志的请求 URI/头，避免记录媒体签名、Cookie 和凭据。

本机 `curl https://域名/api/v1/health` 应成功；`curl -I https://域名/static/某个已存在媒体` 未带会话应为 401/403。不要把 Cookie 或模型密钥写到终端历史中做调试。登录 429 时检查是否被同一来源反复尝试，不用开放后端端口绕过限流。

## 6. 一致性备份与恢复

暂停新任务并处理好正在执行的任务，再执行：

```sh
install -d -m 700 /srv/huobao-backups
BACKUP_DIR="/srv/huobao-backups/backup-$(date -u +%Y%m%d-%H%M%S)"
sh deploy/backup.sh "$BACKUP_DIR"
```

目录必须不存在。脚本先停止 proxy/app，保留 PostgreSQL，备份自定义格式数据库、整个媒体/工作区卷、证书、私有配置和密码文件，并生成校验清单；失败不会自动恢复对外写入，完成后也保持服务停止。备份目录权限为 700，包含模型密钥和账号哈希，应另行加密或通过受控通道复制离机保管。它不是 Git 产物。

如只是备份，确认成功后恢复服务：

```sh
dc up -d --wait app proxy
```

恢复只允许全新 Compose 项目/卷，脚本会拒绝已有同名目标，**不清空原部署**：

```sh
# 先停旧 proxy/app，避免公网端口冲突和双写。
dc stop proxy app
RESTORE_PROJECT="huobao-restore-$(date -u +%Y%m%d-%H%M%S)"
# BACKUP_DIR 必须指向上一步已完成的备份目录。
sh deploy/restore.sh "$BACKUP_DIR" "$RESTORE_PROJECT"
```

先核对备份 `commit.txt`、`app-image-id.txt` 和当前应用镜像是否匹配。恢复脚本用当前受保护的 secret 初始化新 PostgreSQL，再单事务 pg_restore（不恢复数据库服务角色密码），恢复应用账号数据、媒体/工作区和证书；完成后不启动应用/代理。若磁盘或数据库恢复失败，保持旧卷不动，排查后使用另一个全新项目名重试。

确认版本与配置正确后，显式启动新项目；旧应用必须保持停止：

```sh
dc -p "$RESTORE_PROJECT" up -d --wait app proxy
```

上面的变量使用合法且独立的项目名；换终端后应显式重新设置 BACKUP_DIR 和 RESTORE_PROJECT 为已保存值。后续该部署的所有 dc 命令均应指定相同 `-p`。对恢复项目备份时使用 `sh deploy/backup.sh "$BACKUP_DIR" "$RESTORE_PROJECT"`（BACKUP_DIR 应为新的空备份路径），不能误备份默认项目。恢复需要演练和浏览器验收；本地容器演练记录见[Docker 验收记录](docker-validation.zh-CN.md)，正式部署仍须用自己的新备份验收。

## 7. 显式更新与回滚

每次更新先记录旧 commit、旧镜像标签，处理完任务并运行第 6 节停写备份。`git status` 有不明改动时先处理，不覆盖。取回并检出已审核的新版本，给 `deploy/demo.env` 设置**新** APP_IMAGE/APP_VERSION，保留旧镜像和备份，不复用同一镜像标签：

```sh
git fetch origin
git switch --detach 已审核的新commit或tag
nano deploy/demo.env
dc build --pull app
# app/proxy 此时仍停止。迁移必须人工显式执行。
dc run --rm --no-deps app node --import tsx scripts/pg-db.ts migrate
dc up -d --wait app proxy
```

本版本的迁移命令是版本/校验和受控的显式幂等迁移，启动服务不会代替你执行。**数据库结构未变化且新版本未写入不兼容数据**时，可保持数据库/数据卷，停 app/proxy，检出旧 commit，把 APP_IMAGE/APP_VERSION 改回旧标签，`dc up -d --no-build --wait app proxy`。不要使用旧源码重新构建相同标签来假装回滚到旧镜像。

如果迁移改变了结构或出现不兼容数据，不直接用旧程序启动新库；按第 6 节把更新前备份恢复到新项目/卷，匹配旧代码与旧镜像后验收切换。更新后新增写入不会自动出现在更新前备份中，恢复前必须停写并保留当前库/媒体副本，制定对账方案。不能盲目回滚丢失新增内容。

## 本地验证记录和边界

- 已通过 Docker Compose CLI 的配置校验（使用无真实凭据的示例参数），服务只有 app/db/proxy，只有代理发布端口。
- 已通过 Node 22 后端及新增测试类型检查、前端生产静态构建、生产依赖 npm ci dry-run（未执行安装脚本）。继承 SDK 的 Zod peer 警告仍存在，没有通过取消 peer 校验或更换模型协议来掩盖。
- 已通过 HTTPS 配置下 Cookie/CSRF/限流、认证/租户回归和媒体 Range/SPA 测试。
- 已使用官方校验过的本机 Caddy 2.11.9 校验生产 Caddyfile，并以测试 CA 和 Node 22 生产启动命令跑通真实本机 TLS 代理：登录、Secure/HttpOnly Cookie、业务鉴权、SPA、跨站拒绝、视频 206、退出撤销。没有安装系统 CA 或申请公网证书。
- 已通过 secret 文件编码与不进入命令参数的测试、Linux shell 语法及 LF 换行检查。
- 已在独立本机 PostgreSQL 16.10 上用原生 pg_dump/pg_restore 验证账号、配置、迁移记录、完整行内容和恢复后新增序列；另已执行 PostgreSQL 16.16 容器与专用卷验收，具体记录见下方链接。
- 双数据库回归 SQLite 7/7、PostgreSQL 2/2，模型协议检查 19/19 均通过。
- 完整 Linux 镜像及 Compose 本地验收见[Docker 验收记录](docker-validation.zh-CN.md)。普通沙箱无法读取 Docker 配置/管道；正常权限下连接 `desktop-linux` 引擎成功，并非 Docker 引擎不可用。
- 已在临时 Linux 控制器和专用空白测试项目运行完整 init-secrets/backup/restore 脚本，恢复后 25 张表摘要、管理员密码和媒体/工作区标记一致；真实容器 TTY 初始化管理员密码不回显，重复目标安全拒绝覆盖。不是实际 Ubuntu 云服务器验收。
- **未验证**公网 ACME 证书签发、DNS、防火墙、外部网络访问及 Linux 云服务器部署；这些仍需上服务器后逐步验收。本地使用临时 CA，不安装系统信任。
- 未连接云服务器、创建资源、部署公网服务、操作实际数据库或调用真实模型。提交仅包含部署成果；原有锁文件无关元数据改动和 frontend/package-lock.json.bak 留在本地工作区。

### 在本工作区重跑部署相关检查

```powershell
Set-Location D:\aigc-project\huobao-drama
$env:PATH = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation;' + $env:PATH
docker --context desktop-linux compose --env-file deploy/demo.env.example -f docker-compose.yml config --quiet
node backend/node_modules/typescript/bin/tsc -p backend/tsconfig.validation.json
Set-Location backend
node --import tsx --test tests/deployment.test.ts
node --test tests/deployment-runtime.test.cjs
```

本机已有 Caddy 时，可设置 CADDY_TEST_BIN 为其绝对路径，再运行 `node --import tsx --test tests/deployment-proxy.test.ts`；它只生成本机测试 CA，不安装系统信任。原生数据库恢复测试需要显式的本机独立 POSTGRES_TEST_URL 和 PG_TOOLS_DIR，再运行 `node --import tsx --test tests/deployment-backup.test.ts`；未设置对应变量时测试会明确跳过，不能标为通过。
