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
COPY packages/upload-engine/package.json ./packages/upload-engine/
COPY apps/main/package.json ./apps/main/
COPY packages/contracts/package.json ./packages/contracts/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  npm pkg delete scripts.prepare \
  && pnpm config set store-dir /pnpm/store \
  && pnpm install --frozen-lockfile -F @moelian/main...

# ===== 构建阶段（Nuxt 4 Nitro node-server 自包含产物 .output） =====
FROM deps AS builder

COPY tsconfig.base.json ./
COPY packages/upload-engine/src ./packages/upload-engine/src
COPY packages/upload-engine/tsconfig.json ./packages/upload-engine/
COPY packages/contracts/src ./packages/contracts/src
COPY packages/contracts/tsconfig.json ./packages/contracts/
COPY apps/main/app ./apps/main/app
COPY apps/main/public ./apps/main/public
COPY apps/main/server ./apps/main/server
COPY apps/main/shared ./apps/main/shared
COPY apps/main/nuxt.config.ts apps/main/tsconfig.json ./apps/main/

RUN pnpm -F @moelian/main build

# ===== 主站生产运行镜像阶段（默认 / --target runtime） =====
FROM node:${NODE_VERSION}-alpine AS runtime

WORKDIR /app

COPY --from=builder --chown=node:node /app/apps/main/.output ./.output

USER node

# NUXT_PUBLIC_API_BASE_URL / NUXT_PUBLIC_SITE_URL / NUXT_API_INTERNAL_BASE_URL /
# NUXT_PUBLIC_UMAMI_WEBSITE_ID / NUXT_PUBLIC_UMAMI_SCRIPT_URL 均为容器运行期环境变量，构建阶段无需传入
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.NITRO_PORT || process.env.PORT || 3000) + '/robots.txt').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--enable-source-maps", ".output/server/index.mjs"]
