#!/bin/sh
# 仅恢复到从未使用过的新 Compose 项目/卷，拒绝覆盖已有部署。
set -eu
cd "$(dirname "$0")/.."
backup=${1:?用法：sh deploy/restore.sh /备份绝对路径 huobao-restore-唯一名字}
project=${2:?请指定新的恢复项目名}
case "$backup" in /*) ;; *) echo '备份必须为绝对路径' >&2; exit 1;; esac
case "$project" in huobao-restore-*) ;; *) echo '恢复项目必须以 huobao-restore- 开头' >&2; exit 1;; esac
case "$project" in *[!a-z0-9-]*) echo '恢复项目名仅允许小写字母、数字和横线' >&2; exit 1;; esac
if [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$project")" ] || \
   [ -n "$(docker volume ls -q --filter "label=com.docker.compose.project=$project")" ]; then
  echo '恢复目标已存在，拒绝覆盖；请检查并使用全新的恢复项目名' >&2; exit 1
fi
(cd "$backup" && sha256sum -c SHA256SUMS)
dc() { docker compose --env-file deploy/demo.env -f docker-compose.yml -p "$project" "$@"; }
# 使用当前受保护的密码文件初始化新库；应用账号密码从 dump 原样恢复。
dc up -d --wait db
dc exec -T db sh -ec 'export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; exec pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --single-transaction --exit-on-error --no-owner --no-acl' < "$backup/database.dump"
dc run --rm --no-deps --user root --entrypoint /bin/sh -v "$backup:/backup:ro" app \
  -ec 'tar -C /app/data --no-same-owner -xpf /backup/app-data.tar; chown -R node:node /app/data'
dc run --rm --no-deps --user root --entrypoint /bin/sh -v "$backup:/backup:ro" proxy \
  -ec 'tar -C /data -xpf /backup/caddy-data.tar'
echo "已恢复到新项目 $project，尚未启动应用/代理；请核对备份 commit、镜像和域名后，按手册显式启动。"
