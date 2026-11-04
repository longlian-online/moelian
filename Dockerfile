# ===== 构建阶段 =====
FROM node:20.19.5-alpine AS base

WORKDIR /app
RUN apk add --no-cache openssl

# 设置pnpm
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

FROM base AS dependencies
# 1. 安装依赖
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# 独立锁定 CLI 依赖，避免迁移镜像携带整套前端/测试工具；CI 校验版本一致。
FROM base AS migration
COPY devops/migration/package.json devops/migration/pnpm-lock.yaml devops/migration/pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile && pnpm store prune && rm -rf /pnpm/store /root/.cache
COPY prisma ./prisma
COPY script/migrate.sh script/migration-preflight.sql ./script/
ENTRYPOINT ["sh", "/app/script/migrate.sh"]

FROM dependencies AS builder

# 2. 复制源码和构建
COPY . .
RUN pnpm run build

# 3. 清理缓存（关键！）
RUN pnpm store prune && \
    rm -rf /pnpm/store/v3/files && \
    rm -rf /root/.cache /tmp/*

# ===== 生产阶段 =====
FROM base AS runtime

# 只复制运行必需
COPY --from=builder /app/.output ./.output
COPY --from=builder /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./

# 生产环境依赖
RUN pnpm install --prod --frozen-lockfile && \
    pnpm store prune && \
    rm -rf /pnpm/store /root/.npm /root/.cache /var/cache/apk/*

EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
