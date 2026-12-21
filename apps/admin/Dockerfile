# syntax=docker/dockerfile:1

# 默认值与根 .node-version 保持一致（CI 通过 --build-arg 从 .node-version 注入）
ARG NODE_VERSION=26.13.1

# ===== 公共 pnpm 基础阶段 =====
FROM node:${NODE_VERSION}-alpine AS pnpm-base

WORKDIR /app

# 从根 package.json#packageManager 派生 pnpm 版本，避免跨文件重复维护
RUN --mount=type=bind,source=package.json,target=/run/package.json \
  PNPM_VERSION="$(node -e "const pm = JSON.parse(require('node:fs').readFileSync('/run/package.json', 'utf8')).packageManager; const m = /^pnpm@([^+]+)/.exec(pm); if (!m) process.exit(1); process.stdout.write(m[1]);")" \
  && npm install -g "pnpm@${PNPM_VERSION}" \
  && rm -rf /root/.npm /root/.cache /tmp/*

# ===== 依赖预取阶段（仅绑定 lockfile 与工作区清单，最大化层缓存） =====
FROM pnpm-base AS deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/admin/package.json ./apps/admin/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/upload-engine/package.json ./packages/upload-engine/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  npm pkg delete scripts.prepare \
  && pnpm config set store-dir /pnpm/store \
  && pnpm install --frozen-lockfile -F @moelian/admin...

# ===== 构建阶段（Vite SPA 静态产物 dist） =====
FROM deps AS builder

# Vite 客户端变量须在构建期注入
ARG VITE_API_BASE_URL=""
ARG VITE_MAIN_SITE_URL=""

ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_MAIN_SITE_URL=${VITE_MAIN_SITE_URL}

COPY tsconfig.base.json ./
COPY packages/contracts/src ./packages/contracts/src
COPY packages/contracts/tsconfig.json ./packages/contracts/
COPY packages/upload-engine/src ./packages/upload-engine/src
COPY packages/upload-engine/tsconfig*.json ./packages/upload-engine/
COPY apps/admin/index.html apps/admin/vite.config.ts ./apps/admin/
COPY apps/admin/tsconfig.json apps/admin/tsconfig.app.json apps/admin/tsconfig.node.json ./apps/admin/
COPY apps/admin/public ./apps/admin/public
COPY apps/admin/src ./apps/admin/src

RUN pnpm -F @moelian/admin build

# ===== 管理端生产运行镜像阶段（默认 / --target runtime） =====
FROM caddy:2-alpine AS runtime

COPY apps/admin/Caddyfile /etc/caddy/Caddyfile
COPY --from=builder /app/apps/admin/dist /srv

ENV PORT=8080 \
    XDG_CONFIG_HOME=/tmp/caddy/config \
    XDG_DATA_HOME=/tmp/caddy/data

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider "http://127.0.0.1:${PORT:-8080}/healthz" || exit 1

CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
