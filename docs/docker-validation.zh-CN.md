# 本机 Linux Docker 验收记录

验收日期：2026-11-30。分支：`feature/deployment`。仅使用合成测试账号、项目和媒体，不接触实际数据库、原备份或实际媒体，不调用模型厂商。

## 环境和构建

- 正常权限下能够连接 `desktop-linux`：Docker Client/Server 27.2.0、Linux/amd64、Compose 2.29.2。受限沙箱对 Docker 配置/命名管道的访问被拒绝，不代表引擎故障。
- 完整多阶段镜像构建成功，标签 `huobao-demo:local-validation-20261130`，镜像 ID `sha256:5238d0466b9a371b166378d50ad27cf3489c3c2e17b93986e5157bc599cca62b`。
- 镜像内完成前端静态生成、后端依赖安装、类型检查及生产依赖裁剪。运行时验证 Node 22.23.5、PostgreSQL 16.16、Caddy 2.11.9；SQLite 原生模块可执行内存查询，中文字体可匹配，FFmpeg 可生成 H.264 MP4。
- 初次构建遇到 Docker Hub 匿名令牌请求超时，Caddy 镜像层首次下载遇到 EOF，Debian HTTP 包下载遇到 502。这些是下载链路问题；镜像拉取重试成功。移除了非必需的外部 Dockerfile 语法前端依赖，运行时 APT 改用官方 HTTPS 源和有限重试，并使用项目专用构建缓存。没有修改 Docker 安全、代理或 context 设置。

## 独立全栈测试

成功项目：`huobao-docker-test-358f29cce8ea`；恢复项目：`huobao-restore-docker-358f29cce8ea`。测试 HTTP/HTTPS 仅监听 `127.0.0.1:29262/22639`，应用和数据库未发布宿主机端口。每个项目使用全新专用卷。

实际通过：

1. 显式迁移、初始化空库及创建测试平台管理员，Compose 应用、PostgreSQL、Caddy 全栈启动，应用/数据库健康检查通过。
2. HTTPS 登录，Cookie 包含 Secure/HttpOnly；未登录业务请求 401，未加入公司的用户业务请求 403。平台管理员创建两家公司，各自账号进入所属公司并创建项目。
3. 两公司分别查询自己的项目，跨公司项目读/改/删、关联其他公司项目、指定其他公司模型配置均被拒绝；公司 owner 无平台用户管理权限，模型列表不返回测试密钥。
4. 上传图片和 FFmpeg 合成视频，所属公司可读、另一公司被拒绝、匿名访问被拒绝。视频 `Range: bytes=0-31` 返回 206、正确 Content-Range 和 32 字节；完整视频字节摘要与源文件一致。SPA 深链返回页面，未知 API 返回 404。
5. 临时 Edge 浏览器实际登录、刷新保持登录、播放视频及跳转到 0.6 秒、退出回登录页。浏览器证书例外仅作用于该临时进程；API 测试客户端显式信任本轮 CA，没有安装系统 CA。
6. 强制重新创建 db/app/proxy 三个容器后，原会话仍有效、项目主键与视频内容保留、可编辑提示词和技能标记文件保留。
7. 停止本轮应用/代理，使用 `pg_dump` 自定义格式、应用卷和 Caddy 数据卷的 tar 备份，恢复到另一个全新项目/卷。`pg_restore` 使用单事务和遇错终止。25 张表逐表行数与完整行内容 SHA-256 摘要一致（包括认证、迁移记录及业务表，不输出原始敏感字段）。恢复后可登录、读取原项目和媒体、读取提示词/技能标记，新增项目序列继续递增，退出后旧会话返回 401。

测试模型配置仅包含合成密钥和不可用本机地址，关闭任务自动恢复，额外给测试应用加载连接拦截器，阻止模型请求；没有调用真实模型。

通过后只清理上述独立测试项目；失败尝试的专用项目也已清理。最终核对原有 20 个容器 ID 全部存在，仍有 11 个运行中，未停止或删除原有容器，未执行全局 prune。测试镜像与构建缓存保留。

本轮报告：`tmp/docker-stack-358f29cce8ea/report.json`。该目录及合成数据备份均被 Git/Docker 构建忽略，不作为生产备份。

## 额外检查和未验证内容

- Node 22 后端验证类型检查通过。
- `tests/deployment.test.ts`：1/1 通过，覆盖 HTTPS Cookie、CSRF 与可信代理限流。
- `tests/deployment-runtime.test.cjs`：2/2 通过，覆盖密码文件编码、密码不进入命令参数及错误信息脱敏。
- 沙箱首次运行 tsx 因 Windows 用户信息读取失败退出；以正常权限重跑通过。
- 没有验证公网 ACME 证书签发、真实域名/DNS、防火墙、外部网络可达性或实际 Linux 云服务器；本轮 Caddy 使用本地临时 CA。
- 已补验完整 Linux `deploy/init-secrets.sh`、`deploy/backup.sh` / `deploy/restore.sh`，以及真实容器 TTY 版管理员初始化，见下方补验记录；仍未在实际 Ubuntu 云服务器执行。
- 没有调用付费模型验证生成效果。此前的协议回归不能代替真实厂商生成验收。

## 重跑命令（Windows PowerShell）

在能够访问 Docker 的 PowerShell 中执行：

```powershell
Set-Location D:\aigc-project\huobao-drama
$env:PATH = 'C:\Users\llr\AppData\Roaming\fnm\node-versions\v22.23.5\installation;' + $env:PATH
node --version
docker --context desktop-linux version
docker --context desktop-linux compose version
docker --context desktop-linux build --progress=plain --build-arg HUOBAO_VERSION=local-docker-validation -t huobao-demo:local-validation-20261130 .
if ($LASTEXITCODE -ne 0) { throw '镜像构建失败，请先检查错误' }
$env:DOCKER_TEST_CONTEXT = 'desktop-linux'
$env:DOCKER_TEST_IMAGE = 'huobao-demo:local-validation-20261130'
node backend/scripts/docker-demo-acceptance.mjs
if ($LASTEXITCODE -ne 0) { throw '验收未通过，请检查报告' }
```

脚本每轮随机创建项目名，选择试绑定成功的 20000–29999 本机端口，不复用既有项目/卷。Windows 高位端口首次绑定曾被系统拒绝，已改用该范围；仍可能遇到试绑定与启动之间的端口争用，失败会清理本轮项目，可查报告后重跑。`docker cp` 无法读取应用的 tmpfs 测试文件，已改用容器 exec 的二进制流读取。

脚本正常结束或捕获到异常都会清理自己的两个项目和卷；若终端被强制杀死，应根据本轮报告的精确项目名检查残留，禁止全局清理。浏览器默认使用本机 Edge，也可通过 `EDGE_TEST_BIN` 指定；缺少浏览器时报告会明确标记未验证，不视为播放通过。

## 运维脚本与管理员 TTY 补验

同日在新项目 `huobao-ops-2b63eaa96fe2` 和 `huobao-restore-ops-2b63eaa96fe2` 执行，报告为 `tmp/docker-ops-2b63eaa96fe2/report.json`，实际通过：

- Linux 环境执行原始 `init-secrets.sh`，不输出密码，重复执行拒绝覆盖。
- 真实 Docker TTY 执行 `/app/entrypoint.sh node --import tsx scripts/pg-db.ts init-admin`，交互输入邮箱及两次合成密码，确认密码没有回显，命令正常退出。恢复后可验证该账号仍为平台管理员，密码哈希可校验原输入。
- Linux 环境执行原始 `backup.sh` 全流程：停止专用项目应用/代理、数据库 dump、媒体/提示词/技能卷归档、证书卷归档、私有配置/密码文件复制、commit/镜像记录及校验清单生成。
- 执行原始 `restore.sh`，校验清单通过，恢复至全新项目/卷。25 张表行数及完整内容摘要相同，管理员密码和媒体/提示词/技能标记文件保留。
- 已有备份目录、已有恢复目标均安全拒绝覆盖。
- 测试项目/卷清理完成，原有容器保留；无真实数据或模型请求。

补验通过一个临时 Linux CLI 控制器运行宿主脚本。控制器为完成本机演练临时连接本机 Docker Socket，使用合成配置和专用路径，结束即删除；**生产 Compose 没有 Socket 挂载，也不部署这个控制器**。该测试仍不能替代实际 Ubuntu 服务器及公网环境验收。

重跑补验（在项目根目录，先按前节配置 Node 22 与 DOCKER_TEST_IMAGE）：

```powershell
docker --context desktop-linux build --progress=plain -f deploy/testing/Dockerfile.ops -t huobao-ops-controller:local-validation deploy/testing
if ($LASTEXITCODE -ne 0) { throw '测试控制器构建失败' }
node backend/scripts/docker-deployment-ops.mjs
if ($LASTEXITCODE -ne 0) { throw '运维补验失败，请检查报告' }
```

测试控制器首次使用原始 CLI 镜像时发现缺少 openssl，已在专用测试 Dockerfile 中补齐并重跑通过，不改变生产镜像或 Docker 设置。测试源码、配置、凭据和备份仅生成在被忽略的 `tmp/` 下。
