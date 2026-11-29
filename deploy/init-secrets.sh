#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p deploy/secrets
if [ -e deploy/secrets/postgres_password ]; then
  echo '数据库密码文件已存在，拒绝覆盖。' >&2
  exit 1
fi
openssl rand -hex 32 > deploy/secrets/postgres_password
chmod 600 deploy/secrets/postgres_password
echo '数据库密码文件已生成，未输出密码；请单独安全备份。'
