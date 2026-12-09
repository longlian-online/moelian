# syntax=docker/dockerfile:1
# cspell:ignore dotenv

ARG NODE_VERSION=26.13.1
ARG PNPM_VERSION=12.21.0

# ===== 公共 pnpm 基础阶段 =====
FROM node:${NODE_VERSION}-alpine AS pnpm-base

ARG PNPM_VERSION

WORKDIR /app

RUN npm install -g "pnpm@${PNPM_VERSION}" \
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
  && pnpm install --frozen-lockfile --filter @moelian/api...

# ===== 构建阶段 =====
FROM deps AS builder

COPY tsconfig.base.json ./
COPY packages/contracts/src ./packages/contracts/src
COPY packages/contracts/tsconfig.json ./packages/contracts/
COPY packages/db/prisma ./packages/db/prisma
COPY packages/db/prisma.config.mts packages/db/tsconfig.json ./packages/db/
COPY packages/db/src ./packages/db/src
COPY packages/upload-engine/src ./packages/upload-engine/src
COPY packages/upload-engine/tsconfig.json ./packages/upload-engine/
COPY apps/api/src ./apps/api/src
COPY apps/api/tsconfig.json apps/api/tsdown.config.mts ./apps/api/

RUN rm -rf packages/db/src/generated/prisma \
  && pnpm -F @moelian/db generate \
  && pnpm -F @moelian/api build

# 导出仅含运行时生产依赖的独立部署目录（剥离 devDependencies 与无关工作区）
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store \
  && pnpm --filter @moelian/api deploy --prod --legacy /prod/api \
  && rm -rf /prod/api/src /prod/api/tsconfig.json /prod/api/tsdown.config.mts /prod/api/vitest.config.mts

# ===== 数据库迁移镜像阶段（--target migrate） =====
FROM node:${NODE_VERSION}-alpine AS migrate

WORKDIR /app

RUN apk add --no-cache openssl

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/packages/db/node_modules ./packages/db/node_modules
COPY --chown=node:node packages/db/package.json packages/db/prisma.config.mts ./packages/db/
COPY --chown=node:node packages/db/prisma ./packages/db/prisma
COPY --chown=node:node packages/db/src/local-guard.ts ./packages/db/src/local-guard.ts

WORKDIR /app/packages/db
USER node

ENV NODE_ENV=production

CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]

# ===== 后端生产运行镜像阶段（默认 / --target runtime） =====
FROM node:${NODE_VERSION}-alpine AS runtime

WORKDIR /app

COPY --from=builder --chown=node:node /prod/api ./
COPY --from=builder --chown=node:node /app/apps/api/dist ./dist

USER node

ENV NODE_ENV=production \
    MOELIAN_SKIP_DOTENV=true \
    API_HOST=0.0.0.0 \
    API_PORT=3001

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 3001) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--import", "./dist/instrumentation.mjs", "./dist/main.mjs"]
