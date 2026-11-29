#!/bin/sh
# 显式停写备份。结束后保持应用/代理停止，便于继续更新或搬迁。
set -eu
cd "$(dirname "$0")/.."
umask 077
destination=${1:?用法：sh deploy/backup.sh /全新绝对路径}
project=${2:-}
case "$project" in *[!a-z0-9-]*) echo '项目名仅允许小写字母、数字和横线' >&2; exit 1;; esac
case "$destination" in /*) ;; *) echo '必须指定绝对路径' >&2; exit 1;; esac
if [ -e "$destination" ]; then echo '拒绝覆盖已有备份目录' >&2; exit 1; fi
mkdir -m 700 "$destination"
dc() {
  if [ -n "$project" ]; then
    docker compose --env-file deploy/demo.env -f docker-compose.yml -p "$project" "$@"
  else
    docker compose --env-file deploy/demo.env -f docker-compose.yml "$@"
  fi
}
dc stop proxy app
dc exec -T db sh -ec 'export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl' > "$destination/database.dump"
dc run --rm --no-deps --user root --entrypoint /bin/sh -v "$destination:/backup" app \
  -ec 'tar -C /app/data -cpf /backup/app-data.tar .'
dc run --rm --no-deps --user root --entrypoint /bin/sh -v "$destination:/backup" proxy \
  -ec 'tar -C /data -cpf /backup/caddy-data.tar .'
install -m 600 deploy/demo.env "$destination/demo.env"
install -m 600 deploy/secrets/postgres_password "$destination/postgres_password"
git rev-parse HEAD > "$destination/commit.txt"
dc images -q app > "$destination/app-image-id.txt"
(cd "$destination" && sha256sum database.dump app-data.tar caddy-data.tar > SHA256SUMS)
echo '数据库、媒体/工作区、证书及私有配置已备份。服务保持停止；恢复运行请显式执行 compose up -d app proxy。'
