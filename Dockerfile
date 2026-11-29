# 仅使用引擎内置的稳定 Dockerfile 语法，避免额外拉取语法前端镜像。
ARG NODE_IMAGE=node:22.23.5-bookworm-slim
FROM ${NODE_IMAGE} AS frontend-build
WORKDIR /build/frontend
ENV NUXT_TELEMETRY_DISABLED=1
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN node node_modules/nuxt/bin/nuxt.mjs generate --dotenv .deploy-no-env

FROM ${NODE_IMAGE} AS backend-build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build/backend
# ffmpeg-static 安装器检测此变量后不再重复下载二进制。
ENV FFMPEG_BIN=/usr/bin/ffmpeg
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/ ./
RUN npm run typecheck && npm prune --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE} AS runtime
ARG HUOBAO_VERSION=demo
ENV NODE_ENV=production HUOBAO_VERSION=${HUOBAO_VERSION} PORT=5679 HOST=0.0.0.0 \
    FFMPEG_BIN=/usr/bin/ffmpeg FFPROBE_BIN=/usr/bin/ffprobe \
    HUOBAO_DATA_DIR=/app/data SQLITE_PATH=/app/data/huobao.sqlite3 \
    STORAGE_PATH=/app/data/static WORKSPACE_PATH=/app/data/workspace \
    FRONTEND_DIST=/app/frontend-dist DOTENV_CONFIG_PATH=/app/no-dotenv
RUN --mount=type=cache,id=huobao-runtime-apt,target=/var/cache/apt,sharing=locked \
    apt-get -o Acquire::Retries=5 update \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends ca-certificates \
    && sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=5 update \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends \
    ffmpeg fontconfig fonts-noto-cjk fonts-dejavu-core ca-certificates gosu \
    && fc-cache -f && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY --from=backend-build /build/backend/node_modules ./node_modules
COPY --from=backend-build /build/backend/src ./src
COPY --from=backend-build /build/backend/scripts ./scripts
COPY --from=backend-build /build/backend/package.json /build/backend/tsconfig.json ./
COPY --from=frontend-build /build/frontend/.output/public /app/frontend-dist
COPY backend/workspace/skills /app/workspace-template/skills
COPY backend/workspace/prompts /app/workspace-template/prompts
COPY docker/entrypoint.sh /app/entrypoint.sh
COPY docker/runtime-env.cjs /app/runtime-env.cjs
RUN chmod +x /app/entrypoint.sh && mkdir -p /app/data && chown node:node /app/data
VOLUME ["/app/data"]
EXPOSE 5679
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
    CMD node -e "fetch('http://127.0.0.1:5679/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/app/entrypoint.sh"]
# 单实例生产进程，无 watch；不自动迁移或创建管理员。
CMD ["node", "--import", "tsx", "src/index.ts"]
