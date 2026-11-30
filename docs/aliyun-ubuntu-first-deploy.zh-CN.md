# 阿里云香港 Ubuntu 22.04 首次部署

该流程已用于实际部署，已确认事实与仍待验收事项见[云端部署记录](deployment-record.zh-CN.md)。本页的操作步骤不代表每一项均已有云端验收证据。

适用：2 核 4 GiB、40 GiB 系统盘、预装 Docker，单应用实例。代码分支 `feature/deployment`，应用、PostgreSQL 16、Caddy 三服务。以下命令由部署者主动执行，本次没有连接服务器。

**域名尚未确定时，可以完成代码获取、镜像上传、数据库初始化；暂不启动公网 app/proxy，不用随意填的域名申请证书。** 确定域名并完成解析之后再继续 HTTPS 启动。示例中的 `demo.your-company.com`、`operator@your-company.com`、`SERVER_IP` 都需要替换。

## 1. Windows 本地执行：构建和上传镜像

不向服务器复制整个工作目录。代码从只读仓库获取，镜像由 `.dockerignore` 排除私有数据；不传 `.env`、数据库、媒体或原验收备份。

```powershell
Set-Location D:\aigc-project\huobao-drama
git branch --show-current
git log -1 --oneline
docker --context desktop-linux version

# demo-001 是本次发布的独有标签；以后更新要更换标签。
docker --context desktop-linux build --platform linux/amd64 --progress=plain --build-arg HUOBAO_VERSION=demo-001 -t huobao-demo:demo-001 .
if ($LASTEXITCODE -ne 0) { throw '镜像构建失败' }
New-Item -ItemType Directory -Force tmp\deploy-release | Out-Null
docker --context desktop-linux image save --output tmp\deploy-release\huobao-demo-demo-001.tar huobao-demo:demo-001
if ($LASTEXITCODE -ne 0) { throw '镜像导出失败' }
Get-FileHash -Algorithm SHA256 tmp\deploy-release\huobao-demo-demo-001.tar

$serverIp = 'SERVER_IP'
$serverUser = 'ubuntu' # 替换为创建实例时的实际 SSH 用户，可能是 root。
scp tmp\deploy-release\huobao-demo-demo-001.tar "${serverUser}@${serverIp}:huobao-demo-demo-001.tar"
if ($LASTEXITCODE -ne 0) { throw '镜像上传失败' }
ssh "${serverUser}@${serverIp}"
```

SSH 需要密钥文件时给 scp/ssh 增加 `-i 密钥绝对路径`，不复制该私钥到仓库。首次 SSH 核对云控制台提供的主机指纹。

## 2. Ubuntu 服务器执行：检查预装环境

以下命令在新打开的 **Ubuntu SSH 终端**执行；后续代码块都是 Ubuntu 命令。

```sh
# 先记录上传文件绝对路径，然后切到 root。
realpath "$HOME/huobao-demo-demo-001.tar"
sudo -i

cat /etc/os-release
uname -m
docker version
docker compose version
docker buildx version
docker ps
free -h
df -h /
ss -lntp
apt-get update
apt-get install -y git openssh-client ca-certificates openssl nano
```

若已经是 root，跳过 `sudo -i`。确认 `uname -m` 为 `x86_64`，否则不要使用本次 amd64 镜像。预装 Docker 正常就不重新安装、不重启引擎；若 Compose 或 Buildx 缺失，先根据当前安装来源补齐插件，参考 [Docker 官方 Ubuntu 文档](https://docs.docker.com/engine/install/ubuntu/)，不混装两套引擎。系统盘需同时容纳上传 tar、解压镜像、PostgreSQL 和媒体；空间不足先处理，不执行全局 prune。

在阿里云安全组允许 SSH（尽量限管理来源 IP）、TCP 80/443，UDP 443 为可选 HTTP/3。不要开放 5432/5679。若系统已有其他服务占用 80/443，先协调，不能停止别人的容器。主机防火墙规则要保留实际 SSH 端口。

## 3. Ubuntu：使用只读 Deploy Key 获取私有仓库

```sh
install -d -m 700 /root/.ssh
ssh-keygen -t ed25519 -f /root/.ssh/huobao_deploy -C huobao-demo-readonly
cat /root/.ssh/huobao_deploy.pub
```

只把公钥加入 GitHub 仓库 **Settings → Deploy keys → Add deploy key**，**不勾选 Allow write access**。私钥留在 `/root/.ssh`，不上传仓库。Deploy Key 默认只读且只授权该仓库，见 [GitHub 官方说明](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)。设置口令时通过交互输入，后续 Git 操作会提示口令；不写进脚本。

```sh
export GIT_SSH_COMMAND='ssh -i /root/.ssh/huobao_deploy -o IdentitiesOnly=yes'
# 首次连接出现指纹时，先与下方官方页面核对，再接受。
ssh -i /root/.ssh/huobao_deploy -o IdentitiesOnly=yes -T git@github.com
```

GitHub 成功认证会提示不提供 shell，退出码通常为 1；以认证提示判断。指纹核对见 [GitHub 官方主机指纹](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints)。不关闭 StrictHostKeyChecking，不把令牌放在 URL 或命令里。

```sh
git clone --branch feature/deployment --single-branch git@github.com:llrznhy/AIGC-drama.git /opt/huobao-drama
cd /opt/huobao-drama
git status --short
git log -1 --oneline
git rev-parse HEAD
```

记录完整 commit 并与 Windows 中本次提交一致。不执行 reset --hard，不合并主分支。

## 4. Ubuntu：载入镜像与私有配置

```sh
# 使用第 2 节 realpath 记录的路径；root 用户上传时通常是 /root/ 下。
IMAGE_TAR=/home/ubuntu/huobao-demo-demo-001.tar
sha256sum "$IMAGE_TAR"
# 与 Windows Get-FileHash 比对一致后再载入。
docker image load --input "$IMAGE_TAR"
docker image inspect huobao-demo:demo-001 --format '{{.Os}}/{{.Architecture}}'

cd /opt/huobao-drama
umask 077
cp deploy/demo.env.example deploy/demo.env
nano deploy/demo.env
sh deploy/init-secrets.sh
```

不要重复生成或覆盖已有密码文件。`deploy/demo.env` 内容为非敏感部署参数：

```dotenv
DEMO_DOMAIN=demo.your-company.com
ACME_EMAIL=operator@your-company.com
APP_IMAGE=huobao-demo:demo-001
APP_VERSION=demo-001
SKIP_TASK_RECOVERY=1
```

域名尚未确定时保持示例域名仅用于下面的内部初始化，**不要启动 proxy**。确定域名后把 A 记录指向公网 IP（不要设置不可达的 AAAA），然后把配置改成真实域名。模型密钥通过登录后的公司模型设置保存，不写进前端变量或镜像。

```sh
dc() { docker compose --env-file deploy/demo.env -f docker-compose.yml "$@"; }
dc config --quiet
dc pull db proxy
dc up -d --wait db
```

本路线在本地构建并载入镜像，服务器不必安装 Node/npm，不运行 `dc build`。新 SSH 终端中需要重新 `cd /opt/huobao-drama` 并定义 dc 函数。

## 5. Ubuntu：初始化空 Demo 或导入当前数据，二选一

全新空 Demo：

```sh
dc run --rm --no-deps app node --import tsx scripts/pg-db.ts migrate
dc run --rm --no-deps app node --import tsx scripts/pg-db.ts init-empty
dc run --rm --no-deps app node --import tsx scripts/pg-db.ts init-admin
```

管理员命令必须在交互 SSH 终端中运行，**不加 `-T`**；输入邮箱、至少 12 位密码并确认，密码不回显、不通过参数传递。管理员邮箱由你输入，没有默认管理员。

若搬迁本机已有数据，**不执行 init-empty**，按[完整手册 4B](linux-https-demo.zh-CN.md#4b-搬迁现有运行数据与-4a-二选一)先停止本地所有写入、重新备份当前 SQLite/媒体/工作区，再显式 migrate/import/verify。不能把旧验收备份当最新数据；数据库导入不会搬迁媒体文件。已导入的管理员可继续使用，无需重复初始化。

## 6. Ubuntu：确定域名后启动 HTTPS

确认配置已改成真实域名、DNS 和安全组正确，才执行：

```sh
cd /opt/huobao-drama
dc config --quiet
dc up -d --wait app
dc up -d --wait proxy
dc ps
dc logs --tail 80 app proxy
```

浏览器在 Windows 打开 `https://你的实际域名/login`。管理员登录后刷新、查看历史公司或创建新公司，使用两个公司账号验证隔离，上传测试图片/视频并拖动播放，退出后媒体及业务访问被拦截。公网证书必须被浏览器正常信任，不能用忽略证书错误代替公网验收。

公网 ACME、DNS、阿里云安全组和本服务器的资源峰值尚未验证。2 核 4 GiB 先控制并发，不同时执行多项视频生成/合并；保持足够磁盘空间。保留 `SKIP_TASK_RECOVERY=1`，未核对历史任务前不自动恢复可能计费的任务。

## 7. Ubuntu：首次备份、恢复演练与后续更新

先暂停新任务并等现有任务结束，停止外部写入后：

```sh
cd /opt/huobao-drama
install -d -m 700 /srv/huobao-backups
BACKUP_DIR="/srv/huobao-backups/backup-$(date -u +%Y%m%d-%H%M%S)"
sh deploy/backup.sh "$BACKUP_DIR"
# 成功后 app/proxy 保持停止；仅继续运行时执行：
dc up -d --wait app proxy
```

备份含数据库、媒体/工作区、证书、私有配置及密码文件，不能提交 Git，需另外离机安全保存。恢复只允许全新项目/卷；先 `dc stop proxy app`，使用 `sh deploy/restore.sh "$BACKUP_DIR" "huobao-restore-唯一名字"`，核对 commit/镜像/域名后显式启动新项目。完整命令和回滚条件见[部署手册第 6–7 节](linux-https-demo.zh-CN.md#6-一致性备份与恢复)。更新前必须重新备份；有不兼容迁移时恢复旧备份与旧镜像，而非直接让旧程序访问新库。
