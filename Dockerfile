# ===== 构建阶段 =====
FROM node:26.13.1-alpine AS builder

WORKDIR /app

# 安装 pnpm
RUN npm install -g pnpm@12.21.0 && rm -rf /root/.npm /root/.cache /tmp/*

# 1. 预取依赖至 store（仅绑定 lockfile 与工作区配置，最大化层缓存）
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch

# 2. 复制源码、离线安装依赖并构建
COPY . .
RUN pnpm install --offline --frozen-lockfile
RUN pnpm run build

# 3. 清理缓存（关键！）
RUN pnpm store prune && \
    rm -rf "$(pnpm store path)" /root/.npm /root/.cache /tmp/*

# ===== 生产阶段 =====
FROM node:26.13.1-alpine

WORKDIR /app

# 安装 pnpm
RUN npm install -g pnpm@12.21.0 && rm -rf /root/.npm /root/.cache /tmp/*

# 只复制运行必需
COPY --from=builder /app/.output ./.output
COPY --from=builder /app/observability ./observability
COPY --from=builder /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./

# 生产环境依赖
RUN pnpm install --prod --frozen-lockfile && \
    pnpm store prune && \
    rm -rf "$(pnpm store path)" /root/.npm /root/.cache /tmp/* /var/cache/apk/*

EXPOSE 3000
CMD ["node", "--import", "./observability/telemetry.mjs", ".output/server/index.mjs"]
