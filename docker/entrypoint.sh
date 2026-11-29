#!/bin/sh
set -eu
umask 027
mkdir -p /app/data/static /app/data/workspace
# 首次补模板；后续连用户删除模板的决定也保留，不在更新时重新填回。
if [ ! -e /app/data/workspace/.template-version ]; then
  cp -an /app/workspace-template/. /app/data/workspace/
  touch /app/data/workspace/.template-version
fi
chown -R node:node /app/data
cd /app/backend
exec node /app/runtime-env.cjs "$@"
