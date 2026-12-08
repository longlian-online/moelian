<p align="center">
  <img src="public/moelian-logo.png" alt="moelian" width="480" />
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

配置位于 `public/manifest.json`，图标位于 `public/icons/`，iOS 主屏幕元信息位于 `nuxt.config.ts`。正式环境使用 HTTPS；手机访问局域网 HTTP 开发地址时，安装效果可能不同。

浏览器默认探测的 `/apple-touch-icon.png` 会通过 301 跳转到 `/icons/apple-touch-icon.png`，复用同一份 iOS 图标。

当前需要联网阅读，未接入 Service Worker 或离线章节缓存。已有安装的名称或图标未更新时，可移除后重新添加。

## 技术栈

| 层级           | 技术                                                                           |
| -------------- | ------------------------------------------------------------------------------ |
| 页面与交互     | Nuxt 4、Vue 3、TypeScript（TS 6 / TS 7 并存，strict）                          |
| 界面与状态     | Vuetify 3、Pinia 4                                                             |
| 服务端         | Nitro / H3                                                                     |
| 数据库         | PostgreSQL、Prisma 7（`@prisma/adapter-pg`）                                   |
| 文件存储       | 腾讯云 COS                                                                     |
| 日志与可观测性 | Winston、OpenTelemetry v3                                                      |
| 规范与测试     | Oxfmt、Oxlint（Type-Aware + Vize）、CSpell、Knip、Vitest 5                     |
| 构建与交付     | pnpm 12、Docker、GitHub Actions、Lefthook、Renovate（`.github/renovate.json`） |

## 本地开发

使用 **Node.js 26.13.1**（见 `.node-version`）和 **pnpm 12.21.0**（见 `package.json#packageManager`）；macOS 推荐安装 [OrbStack](https://orbstack.dev/)（`brew install --cask orbstack`），开箱获得本地 PostgreSQL 17 与绿锁 HTTPS 本地域名（`https://admin.moelian.orb.local`、`https://api.moelian.orb.local`、`https://moelian.orb.local`）；非 OrbStack 环境会自动优雅降级为 `http://localhost:5173`。

### 3 步零密钥冷启动

```bash
git clone <repo-url> && cd moelian
pnpm install
pnpm dev --admin
```

- `pnpm install` 保持纯静态、零 Docker 依赖，自动激活 Lefthook Git 钩子并准备 Prisma Client。
- `pnpm dev --admin` 无需手工创建 `.env` 或申请腾讯云 COS 密钥：自动拉起本地 PostgreSQL 17（默认宿主机端口 `55432`）、同步迁移、在空库幂等灌入内置账号（`admin / admin123`）与轻量样板数据、启用本地磁盘对象存储（`.local/storage/`）并并发启动 `api + admin`。
- 若需连接远端 SIT 环境，先执行 `cp .env.sit.example .env.sit.local` 并填入凭据，再按需切换参数；个人本地端口或已有本机 PG 覆盖可放在 `.env.local`。

### 环境切换速查表

| 场景                                       | 命令                                | 说明                                                                         |
| ------------------------------------------ | ----------------------------------- | ---------------------------------------------------------------------------- |
| 零配置本地全栈开发（推荐）                 | `pnpm dev --admin`                  | 本地 PG 17 + 幂等 Seed + `.local/storage` + API + Admin                      |
| 交互式菜单选择服务与环境                   | `pnpm dev`                          | TTY 终端两步选择目标应用与 `local` / `sit` 档位                              |
| 本地后端直连 SIT 数据库与 COS              | `pnpm dev --admin --env sit`        | 读取 `.env.sit.local`，强制 COS 驱动，锁定禁止自动迁移/重置                  |
| 纯前端经代理连远端 SIT API（免 Docker/DB） | `pnpm dev --admin --api sit`        | 读取 `.env.sit.local` 的 `SIT_API_URL`，经 Vite `/api` 代理转发并保活 Cookie |
| 仅启动本地 API                             | `pnpm dev --api`                    | 本地 PG 17 + API 服务 + Scalar `/docs`                                       |
| 清空并重建本地样板数据                     | `pnpm dev --admin --reset`          | 仅 `--env local` 允许，经白名单护栏保护远端库                                |
| 跳过 OrbStack HTTPS 网关                   | `pnpm dev --admin --no-gateway`     | 强制走 `http://localhost:5173` 与 Vite `/api` 代理                           |
| 环境体检 / 停止容器                        | `pnpm dev doctor` / `pnpm dev down` | 检查工具链与端口状态 / 关闭本地 PG 与 Caddy 网关容器                         |

| 命令                                     | 用途                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------- |
| `pnpm dev [选项]`                        | 统一本地开发编排入口（运行 `pnpm dev --help` 查看完整选项）           |
| `pnpm run check`                         | 全量静态门禁（`fmt:check` + `spell` + `lint` + `typecheck` + `knip`） |
| `pnpm run fmt` / `pnpm run fmt:check`    | Oxfmt 格式化 / 格式校验                                               |
| `pnpm run lint`                          | Oxlint + Vize 静态检查（含 Type-Aware 与跨端边界）                    |
| `pnpm run spell`                         | CSpell 全仓拼写检查                                                   |
| `pnpm run typecheck`                     | TS 6 与 TS 7 原生 `tsc` 双重类型检查                                  |
| `pnpm run knip`                          | Knip 死文件、死导出与死依赖检查                                       |
| `pnpm test`                              | 执行全仓 Vitest 测试                                                  |
| `pnpm exec vitest run <测试文件>`        | 执行指定测试                                                          |
| `pnpm build:api` / `pnpm build:admin`    | 分别构建独立后端与管理后台生产产物                                    |
| `pnpm run db:up` / `pnpm run db:down`    | 启动 / 停止本地开发 PostgreSQL 容器                                   |
| `pnpm run db:migrate`                    | 执行本地开发数据库迁移（`prisma migrate dev`）                        |
| `pnpm run db:seed` / `pnpm run db:reset` | 幂等初始化 / 重置本地样板数据（带本地库白名单护栏）                   |
| `pnpm run db:generate`                   | 单独生成 Prisma Client                                                |

后端数据库集成测试只在显式配置独立本机测试库 `API_TEST_DATABASE_URL` 时执行，未配置时跳过。`compose.yaml` 首次初始化数据卷时会自动附建空的 `moelian_api_test` 隔离库（与 `.env.example` 注释示例一致）；首次运行集成测试前需先对测试库执行 `DATABASE_URL="$API_TEST_DATABASE_URL" pnpm -F @moelian/db migrate:deploy`。该测试会清空测试库数据，请先阅读 `apps/api/tests/integration/` 中的限制，切勿指向开发库。

反馈的 PostgreSQL 集成测试在 PR 检查中运行。本地可使用独立的 `moelian_feedback_test` 库，运行方法见[意见反馈文档](docs/engineering/feedback.md)。

## 部署

项目的 EdgeOne 测试服和 1Panel 生产发布流程见 [开发说明](docs/开发说明.md#分支与环境)。

构建后启动 Nuxt 服务：

```bash
pnpm build
node .output/server/index.mjs
```

生产环境需注入环境变量（含 `NUXT_APP_SECRET`、`DATABASE_URL` 及 COS 配置）并提供 PostgreSQL 和 COS 服务；直接启动构建产物时，应由部署平台注入配置。仓库也提供 `Dockerfile`（默认通过 `--import ./observability/telemetry.mjs` 预加载遥测），镜像默认监听 3000 端口。数据库迁移作为部署步骤单独执行（`pnpm exec prisma migrate deploy`）。

部署时将 `NUXT_PUBLIC_SITE_URL` 设置为站点的正式 HTTPS 地址。可选的 `NUXT_PUBLIC_UMAMI_WEBSITE_ID` 留空时关闭 Umami 统计。

旧版 COS 解压回调入口和 NATS 消息处理已移除，不再需要部署 NATS 或配置 COS 工作流回调。管理端继续通过浏览器处理文件、直传 COS 和上传批次确认完成内容入库；历史 COS 资源和阅读接口保持不变，详见 [管理端章节上传](docs/engineering/admin-upload.md)。

## SEO 与站点信息

网站默认名称为 **moelian**，默认简介为：

> moelian，专注百合漫画与小说阅读，陪你在一页页故事里研究一辈子女女关系。

- **默认元信息**：`app/utils/siteMeta.ts` 统一名称和简介，`app/app.vue` 输出默认描述、Open Graph、Twitter Card 和 `WebSite` 结构化数据。漫画、小说首页复用同一简介。
- **页面元信息**：作品详情和章节页提供对应的标题与简介；这些页面保留自己的内容描述。
- **规范地址**：页面 canonical 地址由 `NUXT_PUBLIC_SITE_URL` 与当前路径生成，不带查询参数。
- **站点地图**：`/sitemap.xml` 包含漫画、小说、分类入口，以及已发布且未删除的作品和未删除的标签分类页；当前不包含章节阅读页。
- **抓取规则**：`/robots.txt` 声明站点地图，并禁止抓取 `/admin/`、`/login` 和 `/api/`。
- **渲染方式**：普通内容页面使用现有 SSR 策略，管理后台与登录页为客户端渲染。

更换域名后，应检查 canonical、`/robots.txt` 和 `/sitemap.xml` 中的地址是否一致。SEO 元信息、PWA 安装信息与 README 简介应在修改品牌文案时同步维护。

## 目录结构

```text
app/              Nuxt 4 前端源码（~ / @ 指向此处）
  components/     阅读器、书架、作品详情等组件
  pages/          漫画、小说、分类及后台路由
  composables/    阅读进度、上传、交互等组合式逻辑
  stores/         Pinia 状态
  layouts/        页面布局
  middleware/     路由中间件
  plugins/        Nuxt 插件
  utils/          通用辅助逻辑
  workers/        浏览器端 Web Worker
server/           服务端代码（#server）
  api/            请求入口与校验
  service/        业务规则与流程
  repository/     数据查询与持久化
  routes/         robots.txt、sitemap.xml 等站点路由
shared/           前后端共享 DTO、校验与类型（#shared）
prisma/           数据模型与迁移
observability/    OpenTelemetry 遥测预加载与初始化
lint/             Oxlint 分域规则配置
public/           Logo、图标、manifest 等静态资源
tests/            单元测试、集成测试与生产冒烟脚本
```

## 参与贡献

请先阅读 [贡献指南](CONTRIBUTING.md) 和 [开发约定](AGENTS.md)。提交前执行 `pnpm run check` 与相关测试；涉及构建、配置、依赖或服务端运行时的改动还需执行生产构建。

提交信息和 PR 标题、描述使用中文。`main` 通过 PR 合并，`sit` 仅允许管理员直接推送。运行 `pnpm install` 后会自动通过 Lefthook 启用 `pre-commit` 与中文 `commit-msg` 检查。
