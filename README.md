<p align="center">
  <img src="/apps/main/app/assets/themes/default/logo.webp" alt="moelian" width="480" />
</p>

<p align="center">
  moelian，专注百合漫画与小说阅读，陪你在一页页故事里研究一辈子女女关系。
</p>

<p align="center">
  <a href="https://moelian.longlian.online">在线阅读</a> ·
  <a href="CONTRIBUTING.md">贡献指南</a>
</p>

## 阅读体验

- **漫画阅读**：纵向单页、横向单页、桌面双页，支持日漫方向、触摸滑动、点击和键盘方向键翻页。
- **小说阅读**：适配桌面与手机，可调整阅读主题、字体和排版。
- **继续阅读**：在当前浏览器保存阅读进度，从作品详情返回上次阅读的位置。
- **阅读菜单**：章节选择、页码定位、全屏，以及首尾页提示。
- **发现与分享**：漫画与小说书架、作品搜索、分类筛选、作品分享海报和小说摘录卡。
- **内容管理**：作品与章节管理、批量上传、内容替换、发布和资源清理。

## 添加到主屏幕

网站提供 PWA 基础安装配置，安装名称为 **moelian**，从漫画首页启动，以独立窗口阅读。

- **iPhone / iPad**：在 Safari 打开网站，选择「分享 → 添加到主屏幕」；若出现「作为网页 App 打开」，保持开启。
- **Android / 桌面浏览器**：在浏览器菜单中选择「安装应用」或「添加到主屏幕」，具体入口以浏览器显示为准。

配置位于 `apps/main/public/manifest.json`，图标位于 `apps/main/public/icons/`，iOS 主屏幕元信息位于 `apps/main/nuxt.config.ts`。正式环境使用 HTTPS；手机访问局域网 HTTP 开发地址时，安装效果可能不同。

浏览器默认探测的 `/apple-touch-icon.png` 会通过 301 跳转到 `/icons/apple-touch-icon.png`，复用同一份 iOS 图标。

当前需要联网阅读，未接入 Service Worker 或离线章节缓存。已有安装的名称或图标未更新时，可移除后重新添加。

## 技术栈

| 层级           | 技术                                                                           |
| -------------- | ------------------------------------------------------------------------------ |
| 公开阅读主站   | `apps/main`：Nuxt 4、Vue 3、Vuetify 3、Pinia 4、oRPC Client（原生 SSR）        |
| 独立管理后台   | `apps/admin`：Vite、React 19、React Compiler、HeroUI v3、TanStack Router/Query |
| 独立后端服务   | `apps/api`：NestJS 12、oRPC v2、Scalar OpenAPI 文档、Winston、OpenTelemetry v3 |
| 契约与共享内核 | `packages/contracts`（oRPC + Zod v4）、`packages/upload-engine`                |
| 数据库与存储   | `packages/db`（PostgreSQL 18、Prisma 8 契约/运行时/迁移图）、腾讯云 COS        |
| 规范与测试     | Oxfmt、Oxlint（Type-Aware + Vize）、CSpell、Knip、Vitest 5、TS 6 / TS 7        |
| 构建与交付     | pnpm 12、Docker、GitHub Actions、Lefthook、Renovate（`.github/renovate.json`） |

## 本地开发

### 前置环境

- **最小必选**（修改前端、执行 `pnpm run check` 与常规 `pnpm test` 均**无需 Docker**）：
  - **Git**（仓库根目录已通过 `.gitattributes` 统一文本文件 LF 换行；Windows 克隆前建议开启系统「开发者模式」并设置 `git config --global core.symlinks true` 以保留 `CLAUDE.md` 软链）；
  - **Node.js 26.15.1**（见 `.node-version`，`package.json#engines.node` 要求 `>=26.0.0`）；
  - **pnpm 12.31.0**（见 `package.json#packageManager`，本机安装任意 pnpm 12 后会自动按该字段拉取并切换至锁定版本）。
- **按需可选**（本地运行后端 API、本地数据库或真实 PG/Redis 集成测试时需要容器引擎）：
  - **macOS**：推荐 [OrbStack](https://orbstack.dev/)（`brew install --cask orbstack`），开箱获得本地 PostgreSQL 18、Redis 7 与绿锁 HTTPS 本地域名（`https://admin.moelian.orb.local`、`https://api.moelian.orb.local`、`https://moelian.orb.local`）；
  - **Linux / Windows**：安装 Docker Engine（含 Compose 插件）或 Docker Desktop（WSL2 后端），`pnpm dev` 会自动优雅降级为 `http://localhost:5173`。
- 随时可运行 `pnpm dev doctor` 核对当前 Node / pnpm 版本与 `.node-version` / `packageManager` 是否匹配，以及容器、端口与自动发现的环境清单。首次启动若因网络原因拉取镜像失败，可在容器引擎中配置镜像源或代理，或参考下表改用纯前端直连远端 API（免 Docker）。

### 3 步零密钥冷启动

```bash
git clone <repo-url> && cd moelian
pnpm install
pnpm dev --api --admin
```

- `pnpm install` 保持纯静态、零 Docker 依赖，自动激活 Lefthook Git 钩子并准备前端生成类型。
- `pnpm dev --api --admin`（默认 `-e mock`）完全忽略所有 `.env*`，零配置自动拉起本地 PostgreSQL 18（默认宿主机端口 `55432`）、同步迁移、在空库幂等灌入内置账号（`moelian_admin / Moelian.Dev2026`）与样板数据、启用本地磁盘对象存储（`.local/storage/`）并启动 `api + admin`。
- 启动应用（`--api` / `--admin` / `--main` / `--all`）与环境档位（`-e mock | env | <name>`）彻底正交，**代码中不硬编码任何环境名**：
  - `mock`（默认）：纯净零配置 Docker + Caddy 本地模拟环境；
  - `env`（根目录 `.env`）与任意命名环境 `<name>`（自动扫描仓库根所有 `.env.<name>.local`，如 `.env.sit.local`、`.env.pre.local`、`.env.uat.local`）：遵循**同一套严格 SSOT 规则**，所有容器启停、远端库安全锁、前端 `/api` 代理与界面环境徽章均由文件内容自动推导（非 dev 专用文件可写 `MOELIAN_DEV_IGNORE=true` 跳过交互扫描）。
- 运行期支持静默启动、源头降噪与单键聚焦切换（`a` 全局 / `1` api / `2` admin / `3` main / `e` 告警与错误 / `r` 重启当前聚焦服务 / `u` 重打地址卡片 / `c` 清屏 / `h` 帮助 / `q` 退出），完整原始日志同步落盘至 `.local/logs/*.log`。

### 环境切换速查表

| 场景                                      | 命令                                  | 说明                                                                                |
| ----------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------- |
| 交互式两步选择应用与自动发现环境          | `pnpm dev`                            | Step 1 多选 `api/admin/main` → Step 2 单选 `mock` 或自动扫描到的 `.env*` 环境       |
| 零配置本地后台 / 主站 / 三端全栈          | `pnpm dev --api --admin` / `--all`    | 默认 `-e mock`：本地 PG 18 + 幂等 Seed + `.local/storage` + OrbStack HTTPS 网关     |
| 按根目录 `.env` 全量启动                  | `pnpm dev --api --admin -e env`       | 严格透传 `.env`（支持 Redis / OTel / COS 等）；compose 端口自动拉起对应容器         |
| 本地后端直连命名环境设施（`sit/pre/uat`） | `pnpm dev --api --admin -e <name>`    | 读取 `.env.<name>.local`，远端库自动锁死迁移/重置，前端自动接线本地 API             |
| 纯前端连远端 API（免 Docker/DB）          | `pnpm dev --main -e <name>`           | 仅需 `.env.<name>.local` 中的前端 API URL，经同源 `/api` 代理（同样支持 `--admin`） |
| 仅启动本地 API                            | `pnpm dev --api`                      | 本地 PG 18 + API 服务 + Scalar `/docs`                                              |
| 清空并重建本地样板数据                    | `pnpm dev --api --admin --reset`      | 仅本地数据库 + 包含 `--api` 时允许，经白名单护栏保护远端库                          |
| 跳过 OrbStack HTTPS 网关                  | `pnpm dev --api --admin --no-gateway` | 强制走 `localhost` 端口开发                                                         |
| 环境体检 / 停止容器                       | `pnpm dev doctor` / `pnpm dev down`   | 检查工具链、端口与自动发现的环境文件 / 关闭本地 PG、Redis 与 Caddy 网关容器         |

| 命令                                            | 用途                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `pnpm dev [选项]`                               | 统一本地开发编排入口（运行 `pnpm dev --help` 查看完整选项）                              |
| `pnpm run check`                                | 全量静态门禁（`fmt:check` + `spell` + `lint` + `typecheck` + `knip`）                    |
| `pnpm run fmt` / `pnpm run fmt:check`           | Oxfmt 格式化 / 格式校验                                                                  |
| `pnpm run lint`                                 | Oxlint + Vize 静态检查（含 Type-Aware 与跨端边界）                                       |
| `pnpm run spell`                                | CSpell 全仓拼写检查                                                                      |
| `pnpm run typecheck`                            | TS 6 与 TS 7 原生 `tsc` 双重类型检查                                                     |
| `pnpm run knip`                                 | Knip 死文件、死导出、死依赖与 catalog 检查                                               |
| `pnpm test`                                     | 执行全仓 Vitest 测试                                                                     |
| `pnpm test:integration`                         | 拉起本地 PG + Redis、迁移隔离库 `moelian_api_test` 并运行后端集成测试                    |
| `pnpm exec vitest run <测试文件>`               | 执行指定测试                                                                             |
| `pnpm build:api` / `build:admin` / `build:main` | 分别构建后端服务、独立管理后台与公开阅读主站生产产物                                     |
| `pnpm run db:up` / `pnpm run db:down`           | 启动 / 停止本地开发 PostgreSQL 容器                                                      |
| `pnpm run db:plan`                              | 根据契约变更规划新的 Prisma 8 迁移包（`prisma migration plan`）                          |
| `pnpm run db:migrate`                           | 向目标库应用待执行 Prisma 8 迁移（`prisma db migrate --no-advance-ref`）                 |
| `pnpm run db:status` / `pnpm run db:verify`     | 查看迁移图状态 / 校验目标库结构与契约签名                                                |
| `pnpm run db:seed` / `pnpm run db:reset`        | 幂等初始化 / 重置本地样板数据（带本地库白名单护栏）                                      |
| `pnpm run db:contract:emit`                     | 根据 `packages/db/contract/*.prisma` 重新生成 Prisma 8 静态契约（`contract.json/.d.ts`） |

后端真实 PostgreSQL / Redis 集成测试在常规 `pnpm test` 中默认跳过，仅在显式配置 `API_TEST_DATABASE_URL` / `API_TEST_REDIS_URL` 时执行。日常可直接运行 `pnpm test:integration`，脚本会自动拉起本地 `compose.yaml` 的 `postgres` 与 `redis`、确保并迁移隔离库 `moelian_api_test` 后执行 `apps/api/tests/integration/`（内置本地库与 `_test` 库名护栏，严禁指向开发库）。

## 部署

v2 三端分别独立部署，完整拓扑、环境变量、容器构建与 CI/CD 流水线规范见 [部署与 CI/CD 架构](docs/engineering/deployment.md)：

- **公开阅读主站（`apps/main`）**：通过 `apps/main/Dockerfile`（Nuxt 4 Nitro `node-server`，默认监听 `3000`）构建并推送至 GHCR 与 CNB，运行期注入 `NUXT_PUBLIC_API_BASE_URL`、`NUXT_PUBLIC_SITE_URL`、`NUXT_APP_SECRET` 与可选统计/内网参数。
- **独立管理后台（`apps/admin`）**：通过 `apps/admin/Dockerfile`（Caddy 2 托管 Vite SPA，默认监听 `8080`）构建并推送至 GHCR 与 CNB，构建期注入 `VITE_API_BASE_URL` 与 `VITE_MAIN_SITE_URL`。
- **唯一后端与数据库迁移（`apps/api` + `packages/db`）**：通过多阶段 `apps/api/Dockerfile`（`runtime` 与 `migrate` 双目标）构建并推送至 GHCR 与 CNB，连接 PostgreSQL 18、Redis 与腾讯云 COS，默认监听 `3001`，探针为 `/healthz` 与 `/readyz`。

章节直传、漫画理图、小说改字与双对象存储驱动详见 [上传引擎与对象存储契约](docs/engineering/upload-and-storage.md)。

## SEO 与站点信息

网站默认名称为 **moelian**，默认简介为：

> moelian，专注百合漫画与小说阅读，陪你在一页页故事里研究一辈子女女关系。

- **默认元信息**：`apps/main/app/utils/siteMeta.ts` 统一名称和简介，`apps/main/app/app.vue` 输出默认描述、Open Graph、Twitter Card 和 `WebSite` 结构化数据。漫画、小说首页复用同一简介。
- **页面元信息**：作品详情、搜索页和章节页提供对应的标题与简介；小说阅读页由服务端原生 SSR 直出正文。
- **规范地址**：页面 canonical 地址由 `NUXT_PUBLIC_SITE_URL` 与当前路径生成，不带查询参数。
- **站点地图**：`/sitemap.xml` 通过 `apps/api` 的 `GET /public/sitemap` 汇总漫画、小说、分类入口，以及已发布且未删除的作品和未删除的标签分类页；当前不包含章节阅读页。
- **抓取规则**：`/robots.txt` 声明站点地图并放行公开页面；主站不包含 `/admin` 与 `/login` 路由，直接访问返回 `404`。
- **渲染方式**：公开阅读主站全程采用 SSR 渲染；独立管理后台部署在独立子域 `apps/admin`。

更换域名后，应检查 canonical、`/robots.txt` 和 `/sitemap.xml` 中的地址是否一致。SEO 元信息、PWA 安装信息与 README 简介应在修改品牌文案时同步维护。

## 目录结构

```text
apps/
  main/             公开阅读主站（Nuxt 4，无 DB、读者账号经 /user/* 会话 Cookie 维护）
    app/            页面、组件、组合式函数、Pinia 状态、纯前端类型与工具
    server/routes/  轻量 SEO 路由（robots.txt、sitemap.xml）
    public/         Logo、图标、manifest 等静态资源
    tests/          客户端与 SEO 路由单元测试
  admin/            独立内容管理后台（Vite + React 19 + HeroUI v3）
  api/              唯一后端服务（NestJS 12 + oRPC v2 + OTel/Winston）
packages/
  contracts/        跨端 oRPC 接口契约、错误与时区单一真源
  db/               Prisma 7 Schema、迁移与数据库客户端封装
  upload-engine/    跨端漫画/小说上传预处理与暂存转正引擎
lint/               Oxlint 分域与跨包边界规则配置
scripts/            本地开发编排、Seed 与准备脚本
tests/              跨包边界、规则与工程脚本测试
```

## 参与贡献

请先阅读 [贡献指南](CONTRIBUTING.md) 和 [开发约定](AGENTS.md)。提交前执行 `pnpm run check` 与相关测试；涉及构建、配置、依赖或服务端运行时的改动还需执行生产构建。

提交信息和 PR 标题、描述使用中文。`main` 通过 PR 合并，`sit` 仅允许管理员直接推送。运行 `pnpm install` 后会自动通过 Lefthook 启用 `pre-commit` 与中文 `commit-msg` 检查。
