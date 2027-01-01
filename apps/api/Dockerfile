# syntax=docker/dockerfile:1
# cspell:ignore dotenv

# 默认值与根 .node-version 保持一致（CI 通过 --build-arg 从 .node-version 注入）
ARG NODE_VERSION=26.15.1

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
COPY apps/api/package.json ./apps/api/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/db/package.json ./packages/db/
COPY packages/upload-engine/package.json ./packages/upload-engine/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  npm pkg delete scripts.prepare \
  && pnpm config set store-dir /pnpm/store \
  && pnpm install --frozen-lockfile -F @moelian/api...

# ===== 生产依赖裁剪阶段（与源码构建解耦，避免业务代码变更破坏依赖层缓存） =====
FROM deps AS prod-deps

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store \
  && pnpm -F @moelian/api deploy --prod --legacy /prod/api

# ===== 构建阶段 =====
FROM deps AS builder

COPY tsconfig.base.json ./
COPY packages/contracts/src ./packages/contracts/src
COPY packages/contracts/tsconfig.json ./packages/contracts/
COPY packages/db/prisma.config.ts packages/db/tsconfig.json ./packages/db/
COPY packages/db/src ./packages/db/src
COPY packages/upload-engine/src ./packages/upload-engine/src
COPY packages/upload-engine/tsconfig.json ./packages/upload-engine/
COPY apps/api/src ./apps/api/src
COPY apps/api/tsconfig.json apps/api/tsdown.config.mts ./apps/api/

RUN pnpm -F @moelian/api build

# ===== 迁移专用依赖阶段（仅裁剪 @moelian/db 依赖，剥离根工具链与应用依赖以缩减体积） =====
FROM pnpm-base AS migrate-deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/db/package.json ./packages/db/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  npm pkg delete scripts.prepare \
  && pnpm config set store-dir /pnpm/store \
  && pnpm install --frozen-lockfile -F @moelian/db \
  && pnpm -F @moelian/db deploy --legacy /prod/migrate

# ===== 数据库迁移镜像阶段（--target migrate） =====
FROM node:${NODE_VERSION}-alpine AS migrate

WORKDIR /app

COPY --from=migrate-deps --chown=node:node /prod/migrate/node_modules ./node_modules
COPY --chown=node:node packages/db/package.json packages/db/prisma.config.ts ./
COPY --chown=node:node packages/db/contract ./contract
COPY --chown=node:node packages/db/migrations ./migrations
COPY --chown=node:node packages/db/src/local-guard.ts ./src/local-guard.ts
COPY --chown=node:node packages/db/src/generated/prisma8/contract.json ./src/generated/prisma8/contract.json

USER node

ENV NODE_ENV=production \
    PRISMA_DISABLE_TELEMETRY=1

CMD ["./node_modules/.bin/prisma", "db", "migrate", "--no-advance-ref"]

# ===== 后端生产运行镜像阶段（默认 / --target runtime） =====
FROM node:${NODE_VERSION}-alpine AS runtime

WORKDIR /app

COPY --from=prod-deps --chown=node:node /prod/api ./
COPY --from=builder --chown=node:node /app/apps/api/dist ./dist

USER node

ENV NODE_ENV=production \
    MOELIAN_SKIP_DOTENV=true \
    API_HOST=0.0.0.0 \
    API_PORT=3001

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 3001) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--enable-source-maps", "--import", "./dist/instrumentation.mjs", "./dist/main.mjs"]
