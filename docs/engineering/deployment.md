# 部署与 CI/CD 架构（v2）

本文是 Moelian Monorepo 三端容器化部署、环境变量与 GitHub Actions 流水线的单一架构真源。

## 一、三端部署拓扑

```mermaid
flowchart LR
  User["公网用户 / 站务"] -->|"HTTPS"| Ingress["反向代理网关"]

  subgraph Runtime["容器运行时（Docker Compose / GitOps）"]
    Ingress --> Main["moelian-main\nNuxt 4 SSR :3000"]
    Ingress --> Admin["moelian-admin\nCaddy 2 SPA :8080"]
    Ingress --> Api["moelian-api\nNestJS 12 :3001"]
    Migrate["moelian-migrate\n前置迁移容器"]
  end

  Main -->|"SSR 内部/公开只读请求"| Api
  User -->|"浏览器 /user/* 会话 Cookie"| Ingress
  Admin -->|"凭据 API 请求"| Ingress
  Admin -.->|"预签名直传 PUT"| COS

  subgraph Infra["外部基础设施"]
    PG[("PostgreSQL 18")]
    Redis[("Redis 7")]
    COS[("腾讯云 COS")]
    OTel["OTLP Collector（可选）"]
  end

  Api --> PG
  Api --> Redis
  Api --> COS
  Api -.->|"可选 OTLP/HTTP"| OTel
  Migrate --> PG
```

| 应用          | 部署载体     | 产物与入口                                                       | 状态 / 密钥归属                                                 |
| ------------- | ------------ | ---------------------------------------------------------------- | --------------------------------------------------------------- |
| `apps/main`   | 常驻容器镜像 | `apps/main/Dockerfile`（`--target runtime`，监听 `:3000`）       | 无 DB、无服务端密钥（浏览器端经 `/user/*` Cookie 维护读者会话） |
| `apps/admin`  | 常驻容器镜像 | `apps/admin/Dockerfile`（Caddy 2 Alpine，监听 `:8080`）          | 无 DB、无服务端密钥                                             |
| `apps/api`    | 常驻容器镜像 | `apps/api/Dockerfile`（`--target runtime`，监听 `:3001`）        | 唯一有状态服务（PG 18、Redis 7+、COS 密钥、Cron、OTel）         |
| `packages/db` | 前置迁移容器 | `apps/api/Dockerfile`（`--target migrate`，`prisma db migrate`） | 仅需 `DATABASE_URL`                                             |

## 二、配置单一事实来源（SSOT）总表

| 配置事实                | 唯一真源                                                                             | 消费与同步方式                                                                                                                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js 开发/容器版本   | `.node-version`                                                                      | `.github/actions/setup-toolchain` 直接读取；`release.yml` 与 `deploy-{api,main,admin}.yml` 读取并通过 `--build-arg NODE_VERSION` 注入 Docker；`apps/{api,main,admin}/Dockerfile` 默认值由 Renovate 与 `.node-version` 成组同步               |
| pnpm 包管理器版本       | `package.json#packageManager`                                                        | `pnpm/action-setup` 自动读取；`apps/{api,main,admin}/Dockerfile` 构建期通过 `--mount=type=bind` 直接解析该字段，零手写重复版本                                                                                                               |
| CI 工具链与部署触发逻辑 | `.github/actions/setup-toolchain/action.yml`、`.github/workflows/_notify-deploy.yml` | `pr-validation.yml`、`release.yml` 与 `deploy-{api,main,admin}.yml` 统一复用                                                                                                                                                                 |
| 应用环境变量（主站）    | 外部部署仓库加密配置（SOPS） / 容器运行期环境变量                                    | 容器启动时注入 `NUXT_API_INTERNAL_BASE_URL`、`NUXT_PUBLIC_API_BASE_URL`、`NUXT_PUBLIC_SITE_URL`、`NUXT_APP_SECRET`、`NUXT_PUBLIC_OG_IMAGE_ALLOWED_ORIGINS`、`NUXT_PUBLIC_UMAMI_*`、`NUXT_PUBLIC_BAIDU_SITE_VERIFICATION`（构建期零域名耦合） |
| 应用环境变量（管理端）  | GitHub Actions Secrets / Variables                                                   | `release.yml` 通过 `secrets.VITE_*`、`deploy-admin.yml` 通过 `vars.SIT_VITE_*`（带默认测试域名）在镜像构建期经 `--build-arg` 注入 `VITE_API_BASE_URL` 与 `VITE_MAIN_SITE_URL`                                                                |
| 应用环境变量（后端）    | 外部部署仓库加密配置（SOPS） / 容器环境变量                                          | 容器固定 `NODE_ENV=production`、`MOELIAN_SKIP_DOTENV=true`、`API_HOST=0.0.0.0`、`API_PORT=3001`                                                                                                                                              |
| Docker 构建上下文过滤   | `.dockerignore`（仓库根）                                                            | `apps/{api,main,admin}/Dockerfile` 均以仓库根目录为 `context: .`，统一排除宿主机产物与敏感文件                                                                                                                                               |
| 本地开发基础设施        | `compose.yaml` + `docker/`                                                           | 仅限本地开发（PG 18、Redis 7 与 OrbStack Caddy 网关），不参与生产部署                                                                                                                                                                        |

## 三、后端容器与数据库迁移（`apps/api/Dockerfile`）

以仓库根目录为构建上下文，提供两个独立目标：

- **`runtime`（默认目标）**：基于 `node:<NODE_VERSION>-alpine`，通过 `pnpm -F @moelian/api deploy --prod --legacy` 剥离开发依赖与无关工作区，仅包含生产依赖层与 `tsdown` 打包后的 `dist/{main,instrumentation}.mjs`，非 root `node` 用户运行，内置 `GET /healthz` 健康检查，启动命令为 `node --enable-source-maps --import ./dist/instrumentation.mjs ./dist/main.mjs`。
- **`migrate`（`--target migrate`）**：独立 `migrate-deps` 阶段通过 `pnpm -F @moelian/db deploy --legacy` 仅保留 `@moelian/db` 所需依赖，纯 Node 运行 Prisma 8 迁移器（无需 `openssl` 或 Rust 引擎），默认启动命令保留 `./node_modules/.bin/prisma db migrate --no-advance-ref` 以同时兼容 `sit` 与 `prod` 共用同一镜像。

```bash
# 本地验证后端运行镜像与迁移镜像
docker build --load -f apps/api/Dockerfile --target runtime -t moelian-api:local .
docker build --load -f apps/api/Dockerfile --target migrate -t moelian-migrate:local .
```

### 后端核心生产环境变量

- **必填**：`DATABASE_URL`（PostgreSQL 18）、`REDIS_URL`（Redis 7，启用持久化与 `noeviction` 策略供 `@nestjs/locks` 分布式锁、全站限流与邮箱验证码风控共用）、`JWT_SECRET`（>= 32 字符）、`MAIN_ALLOWED_ORIGINS`（主站 `/user/*` 凭据 Origin 逗号列表）、`ADMIN_ALLOWED_ORIGINS`（管理端 `/auth/*` 与 `/admin/*` 凭据 Origin 逗号列表；过渡期未配置时兼容回退旧 `CORS_ALLOWED_ORIGINS` 并打印启动警告）、`API_TRUST_PROXY`（`true` / 代理 IP / 集群 CIDR，禁止纯数字）、`STORAGE_DRIVER=cos`、`COS_SECRET_ID` / `COS_SECRET_KEY` / `COS_BUCKET` / `COS_REGION` / `COS_URL`。
- **可选**：`REDIS_KEY_PREFIX`（默认 `moelian`）、`AUTH_COOKIE_DOMAIN`、`MAIL_DRIVER`（默认 `disabled`；启用邮件发码时设为 `smtp` 并配置 `SMTP_HOST`、`SMTP_PORT`、`SMTP_SECURE`、`SMTP_USER`、`SMTP_PASSWORD` 与 `MAIL_FROM`，详见 [user-accounts.md](./user-accounts.md)）、`COS_DOMAIN`、`CDN_ENABLED`（默认 `false`；与 `STORAGE_DRIVER=cos` 同时启用时必须配置无查询串的 `CDN_URL_PREFIX` 与非空 `CDN_AUTH_KEY`，并可选调整 `CDN_AUTH_TTL_SECONDS` 默认 `14400`、`CDN_URL_REUSE_PERCENT` 默认 `50`，详见 [upload-and-storage.md](./upload-and-storage.md)）、`CRON_ENABLED`（默认 `false`，配合 Redis + `@nestjs/locks` 支持多副本开启）、`DOCS_ENABLED`（默认 `false`）、`LOG_LEVEL` / `LOG_FORMAT`、`OTEL_*`（默认 `none` 关闭远程导出）。
- **探针**：存活探针 `GET /healthz`，就绪探针 `GET /readyz`（含数据库 `SELECT 1` 探测）。

### 主站生产容器（`apps/main/Dockerfile`）

以仓库根目录为构建上下文，基于 `node:<NODE_VERSION>-alpine` 构建 Nuxt 4 Nitro `node-server` 自包含产物 `.output`，仅将 `.output` 复制到 `runtime` 运行阶段，非 root `node` 用户运行，默认监听 `:3000`，内置 `GET /robots.txt` 健康检查，启动命令为 `node --enable-source-maps .output/server/index.mjs`。

```bash
# 本地验证主站运行镜像
docker build --load -f apps/main/Dockerfile --target runtime -t moelian-main:local .
```

- **运行期环境变量**（均在容器启动时注入，构建镜像无需传参）：`NUXT_PUBLIC_API_BASE_URL`（公网后端地址）、`NUXT_PUBLIC_SITE_URL`（公开站点地址，同时经 `site-config-bridge.ts` 驱动 canonical、动态 OG 卡片、`/sitemap.xml` 与 `/feed.xml`）、`NUXT_APP_SECRET`（**生产必填**，>= 32 字符随机串，可通过 `npx nuxt-og-image generate-secret` 生成，用于 `nuxt-og-image` v7 严格模式 HMAC URL 签名；缺失时 `/_og/**` 将返回 `500` 而普通页面仍可正常渲染）、`NUXT_API_INTERNAL_BASE_URL`（可选，SSR 走集群内网调用后端）、`NUXT_PUBLIC_OG_IMAGE_ALLOWED_ORIGINS`（可选，逗号分隔的额外受信任封面 Origin 白名单；默认已放行 `NUXT_PUBLIC_SITE_URL` 同主域 `/Cover/` 资源与 `NUXT_PUBLIC_API_BASE_URL`，仅在封面使用独立外域 CDN 或 `CDN_ENABLED=false` 直连 COS 时按需配置）、`NUXT_PUBLIC_UMAMI_WEBSITE_ID` / `NUXT_PUBLIC_UMAMI_SCRIPT_URL`（可选，Umami 站点 ID 与脚本地址，任一项留空则关闭访问统计和[前端异常与性能采集](./observability.md)）、`NUXT_PUBLIC_BAIDU_SITE_VERIFICATION`（可选，百度搜索资源平台站点验证标签，留空则不输出 `baidu-site-verification` meta）。

### 管理端生产容器（`apps/admin/Dockerfile`）

以仓库根目录为构建上下文，构建阶段在 `node:<NODE_VERSION>-alpine` 执行 `pnpm -F @moelian/admin build` 产出静态 SPA `dist`（当 `VITE_API_BASE_URL` 为跨源 `http(s)://` 地址时自动向 `index.html` 注入 `<link rel="preconnect">` 缩短首屏鉴权握手），并用 Node 内置 `node:zlib` 对 `>= 1 kB` 的文本与 WASM 产物预压缩生成 `.zst` / `.br` / `.gz` 伴生文件；运行阶段（`--target runtime`）基于 `caddy:2-alpine` 与 [apps/admin/Caddyfile](../../apps/admin/Caddyfile) 托管 `/srv`，关闭 `auto_https` 与管理端点，默认监听 `:8080`（支持 `PORT` 覆写），提供 `GET /healthz` 探针、`/assets/*` 独立路由（一年 `immutable` 缓存、静态预压缩直出且缺失返回 `404`）、SPA `index.html` 回退（根文档与全部深层回退路由均返回 `no-cache`）、`file_server` 静态预压缩直出（`precompressed zstd br gzip`，并保留 `encode zstd gzip` 兜底）及安全响应头（`X-Frame-Options: DENY`、`X-Robots-Tag: noindex, nofollow`）。

```bash
# 本地验证管理端运行镜像
docker build --load -f apps/admin/Dockerfile --target runtime \
  --build-arg VITE_API_BASE_URL=https://api.example.com \
  --build-arg VITE_MAIN_SITE_URL=https://main.example.com \
  -t moelian-admin:local .
```

- **构建期参数**：`VITE_API_BASE_URL`（站务后台调用后端的公网地址）、`VITE_MAIN_SITE_URL`（后台预览跳转主站地址）；二者均为 Vite 客户端静态替换变量，修改后需重新构建镜像。

## 四、CI/CD 流水线与路径依赖矩阵

分支集成部署与分应用正式发布分离，三端在 `sit` 与正式环境均统一走容器镜像交付：

- **分支持续部署（`deploy-{api,main,admin}.yml`）**：监听 `sit` 分支推送与手动 `workflow_dispatch`，按路径依赖传导触发，统一构建推送至 GHCR + CNB（`:<branch>` + `:sit-<7位SHA>`，与正式发布 `:sha-*` 隔离），随后复用 `.github/workflows/_notify-deploy.yml` 触发外部部署仓库更新对应 `sit/<project>`。
- **分应用正式发布（`release.yml`）**：统一监听 `api/v*`、`main/v*`、`admin/v*` 标签推送；前置校验 SemVer 格式、目标提交位于 `origin/main` 分支，且与对应 `apps/<app>/package.json#version` 一致，构建并同步对应镜像产物（不同步 Git 代码或标签至 CNB），配置 `DEPLOY_REPO` 后自动复用 `.github/workflows/_notify-deploy.yml` 向外部部署仓库发起 `env=prod` 的 `workflow_dispatch`（进入正式环境人工审批门禁）。
- **GitHub Releases 归属**：仅追踪面向普通读者的公开阅读主站（`main/vX.Y.Z`），作为发布流程的子步骤在 `main/v*` 双镜像构建成功后按 [moelian-release](../../.agents/skills/moelian-release/SKILL.md) 汇总面向读者的变更并发布（标题为 Tag 名，稳定版设为 `Latest`，预发布版标记 `Pre-release`）；`api/v*` 与 `admin/v*` 不建 GitHub Release。

| 工作流             | 触发分支 / 标签                 | 监听路径（含 `packages/*` 依赖传导）                                               | 产物与发布策略                                                                                                                                                                                                                                                                                                             |
| ------------------ | ------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `release.yml`      | `api/v*`、`main/v*`、`admin/v*` | 无路径过滤（全量校验）                                                             | 校验 `main` 祖先与 `package.json#version` 后：三端均推送 Docker 镜像至 GHCR + CNB Docker（`:X.Y.Z`、`:X.Y`、`:latest`、`:sha-*`）；`api` 推 `api` + `migrate` 双镜像，`main` 推 `main` 镜像，`admin` 推基于 Caddy 2 的 `admin` 镜像，并通过 `_notify-deploy.yml` 触发外部部署仓库 `prod/moelian-{api,main,admin}` 审批上线 |
| `deploy-api.yml`   | `sit`、`workflow_dispatch`      | `apps/api/**`、`packages/{contracts,db,upload-engine}/**`、根配置、`.dockerignore` | 并发构建推送 `api` 与 `migrate` 至 GHCR + CNB（`:<branch>` + `:sit-*`），通过 `_notify-deploy.yml` 触发外部部署仓库更新 `sit/moelian-api`                                                                                                                                                                                  |
| `deploy-main.yml`  | `sit`、`workflow_dispatch`      | `apps/main/**`、`packages/contracts/**`、根配置、`.dockerignore`、共享工作流       | 构建推送 `main` 镜像至 GHCR + CNB（`:<branch>` + `:sit-*`），通过 `_notify-deploy.yml` 触发外部部署仓库更新 `sit/moelian-main`（测试反代网关按需附加 `X-Robots-Tag: noindex, nofollow`）                                                                                                                                   |
| `deploy-admin.yml` | `sit`、`workflow_dispatch`      | `apps/admin/**`、`packages/{contracts,upload-engine}/**`、根配置、`.dockerignore`  | 注入 `SIT_VITE_*` 构建推送 `admin` 镜像至 GHCR + CNB（`:<branch>` + `:sit-*`），通过 `_notify-deploy.yml` 触发外部部署仓库更新 `sit/moelian-admin`                                                                                                                                                                         |

### 所需 GitHub Actions Secrets / Variables

- **Secrets**：
  - `CNB_TOKEN`（CNB Docker 制品库推送，仅需制品库权限，无需代码仓库写权限）
  - `GITHUB_TOKEN`（GHCR Docker 镜像推送自动注入）
  - `VITE_API_BASE_URL` / `VITE_MAIN_SITE_URL`（`release.yml` 构建正式管理端镜像时注入的 `--build-arg` 构建期变量）
  - `DEPLOY_TRIGGER_TOKEN`（可选，向外部私有部署仓库发送 `workflow_dispatch` 所需的 Fine-grained PAT，仅需目标仓库 `Actions: Read and write` 权限；配置 `DEPLOY_REPO` 时必填）
- **Variables（可选）**：
  - `CNB_REPO`（CNB 目标仓库路径，默认 `longlian.online/moelian`）
  - `DEPLOY_REPO`（外部私有部署仓库，格式 `owner/repo`；未配置时跳过外部触发步骤）
  - `DEPLOY_WORKFLOW`（外部部署仓库接收触发的工作流文件名，默认 `deploy-dispatch.yml`）
  - `DEPLOY_REF`（外部部署仓库接收 `workflow_dispatch` 的分支名，默认 `main`）
  - `DEPLOY_API_PROJECT` / `DEPLOY_MAIN_PROJECT` / `DEPLOY_ADMIN_PROJECT`（外部部署仓库中的 `<env>/<project>` 目录名，默认分别为 `moelian-api`、`moelian-main`、`moelian-admin`）
  - `SIT_VITE_API_BASE_URL` / `SIT_VITE_MAIN_SITE_URL`（`deploy-admin.yml` 构建 `sit` 管理端镜像时注入的构建期地址，默认分别指向测试服 API 与测试服主站）

## 五、上线顺序与回滚约定

涉及数据库迁移或 `packages/contracts` 跨端接口契约变更时，固定遵循以下顺序：

1. **数据库迁移**：运行目标版本的 `migrate` 镜像执行 `prisma db migrate --no-advance-ref`（保持向后兼容，先增不急删）。外部部署仓库在生产环境启用 `packages/db/migrations/app/refs/prod.json` 策略护栏（`data-loss-forbidden`）时按两步落地：
   - **首次存量库初始化**：先经 `prisma db verify --schema-only` 确认 schema 一致（尚未签名的存量库先补跑 `prisma db sign --no-advance-ref`），再一次性覆写容器命令执行 `./node_modules/.bin/prisma db migrate --to prod --permit-policy-change --no-advance-ref` 将 `prod` 策略写入目标库 `prisma.config` 策略记录；
   - **常规生产迁移**：此后生产编排覆写命令为 `./node_modules/.bin/prisma db migrate --to prod --no-advance-ref` 强制受 `prod.json` 策略约束，测试服（`sit`）保持镜像默认 `--no-advance-ref`。
2. **后端升级**：升级 `moelian-api` 至目标版本，确认 `/healthz` 与 `/readyz` 就绪。
3. **前端发布**：再触发或打标签发布 `apps/main`（`main/v*`）与 `apps/admin`（`admin/v*`），拉取新版本主站与管理端容器镜像上线，避免前端提前调用后端尚未上线的新接口。公开契约新增字段（如 `publishedAt`、`updatedAt`、Sitemap 扩展字段与 `shareCoverUrl`）保持可选，确保滚动发布与独立回滚期间双端向后兼容。

回滚时，三端在 `sit` 与正式环境均切回上一不可变镜像版本。

### 作品检索派生列首次上线与存量回填顺序

`Work.search_{title,author,group}_compact` 迁移仅创建默认空字符串列，不含数据库触发器；首次上线新版搜索或更新归一化规则时，必须在具备目标库 `DATABASE_URL` 连通性的运维/发布环境中按以下顺序执行一次性可重入回填脚本 [backfill-work-search.mts](../../scripts/backfill-work-search.mts)（脚本不打入 `apps/api/Dockerfile`，按主键分批乐观更新且保真 `updated_at`）：

1. **执行数据库迁移**：运行目标版本的 `migrate` 镜像完成 `prisma db migrate --no-advance-ref`。
2. **存量作品回填**：先按需执行 `node scripts/backfill-work-search.mts --dry-run` 预检，再执行 `node scripts/backfill-work-search.mts`（可经 `--env-file <path>` 与 `--batch-size <N>` 指定环境与批大小），确认 `mismatched=0` 或全部存量更新完成。
3. **升级后端服务**：滚动发布新版 `moelian-api`，确认 `/healthz` 与 `/readyz` 就绪。
4. **旧副本退出后最终校对**：待旧版 `moelian-api` 副本全部停止写入后，再次幂等执行 `node scripts/backfill-work-search.mts`，补齐滚动发布窗口内由旧副本新建或编辑的作品检索列。
5. **发布前端应用**：按常规顺序发布 `apps/main` 与 `apps/admin`。

### CDN 分级鉴权、双层缓存与 `!style` 零停机切换顺序

启用图片读取端分级防线（Tier 1 公开 SEO 缩略图无签名 + Tier 2 EdgeOne `Type D` 鉴权）与数据万象 `!style` 样式时，严格按四步执行，避免出现全站 `403` 窗口：

1. **云端预置样式**：确认目标 COS 桶保持私有读写并已关闭整桶自动极智压缩与原图保护，启用样式分隔符 `!` 并配齐 10 条固定 `!style` 样式，先在测试图片加速域名全链路回归。
2. **代码默认关闭上线**：保持 `CDN_ENABLED=false`，按 `api → main + admin` 顺序发布三端代码。
3. **开启后端分级出链**：为 `moelian-api` 注入 `CDN_ENABLED=true`、`CDN_URL_PREFIX`、`CDN_AUTH_KEY`、`CDN_AUTH_TTL_SECONDS=14400`、`CDN_URL_REUSE_PERCENT=50`，确认 `/Cover/*` 5 条公开缩略图输出稳定无签名 `!style` 地址，其余资源均携带合法 `token` / `t`。
4. **开启 EdgeOne 4 分支规则与限频兜底**：在生产图片加速域名所属 EdgeOne Zone（切勿误改历史残留 Zone）保留外层 `CacheKey`（`FullURLCache: off` + `QueryString: off`）、`Vary: on`（透传 COS CORS 动态源头，保障 `ShareCard.vue` 跨域画布导出不因缓存污染失效）、`StatusCodeCache`（`404 -> 30s`）、边缘缓存 30 天（`Cache.CustomTime: 2592000`）并新增回源去查询串（`UpstreamRequest.QueryString: ignore`，确保客户端查询串永不透传至 COS/CI），再通过 4 分支有序 `SubRules` 配置分级放行（以 `${http.request.full_uri}` 正则 `^https?://[^/?]+/Cover/[^?]+!(cover_sm|cover_md|cover_share|tag_sm|tag_md)$` 同步锁死 `/Cover/` 前缀、5 条样式白名单与空查询串）：
   - 分支 1：Tier 1 `full_uri` 正则 + 本站 Referer → 无鉴权放行，浏览器 `MaxAge: 2592000`（30 天）；
   - 分支 2：Tier 1 `full_uri` 正则 + 非空第三方 Referer（`matches '.+'`）→ 回落 `Type D` 鉴权（无 `token` 返边缘 `403`）；
   - 分支 3：Tier 1 `full_uri` 正则（空查询串 + 空 Referer，放行搜索引擎与社交抓取器）→ 无鉴权放行，浏览器 `MaxAge: 2592000`（30 天）；
   - 分支 4：兜底全路径（含带任意查询串的 `/Cover/*`、裸原图、`!cover_lg`、`ExtractManga/*`、`ExtractNovel/*`、`Avatar/*`）→ 强制 `Type D` 鉴权（`Timeout: 14400`），浏览器 `MaxAge: 3600`（1 小时）。
   - 同步为该加速域名配置 EdgeOne **单 IP 请求限频**与腾讯云**日流量/带宽突增告警封顶**；切流异常时在 EdgeOne 关闭鉴权规则即可秒级回滚。
