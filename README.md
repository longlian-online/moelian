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

配置位于 `public/manifest.json`，图标位于 `public/icons/`，iOS 主屏幕元信息位于 `nuxt.config.mts`。正式环境使用 HTTPS；手机访问局域网 HTTP 开发地址时，安装效果可能不同。

浏览器默认探测的 `/apple-touch-icon.png` 会通过 301 跳转到 `/icons/apple-touch-icon.png`，复用同一份 iOS 图标。

当前需要联网阅读，未接入 Service Worker 或离线章节缓存。已有安装的名称或图标未更新时，可移除后重新添加。

## 技术栈

| 层级       | 技术                         |
| ---------- | ---------------------------- |
| 页面与交互 | Nuxt 4、Vue 3、TypeScript    |
| 界面与状态 | Vuetify 3、Pinia             |
| 服务端     | Nitro / H3                   |
| 数据库     | PostgreSQL、Prisma           |
| 文件存储   | 腾讯云 COS                   |
| 日志       | Winston                      |
| 检查与测试 | vue-tsc、Vitest              |
| 构建与交付 | pnpm、Docker、GitHub Actions |

## 本地开发

使用 **Node.js 20.19.5** 和 **pnpm 10.33.0**，版本要求见 `package.json`。

```bash
pnpm install
cp .env.example .env
```

按 `.env.example` 填写本地 PostgreSQL、会话密钥和腾讯云 COS 配置。数据库需事先可用，并应用仓库中的 Prisma 迁移。

```bash
pnpm exec prisma migrate deploy
pnpm dev
```

`pnpm dev` 会生成 Prisma Client、准备 Nuxt 类型并执行类型检查，随后启动开发服务。手机联调可使用 `pnpm dev:mobile`。

| 命令                         | 用途                      |
| ---------------------------- | ------------------------- |
| `pnpm static-check`          | TypeScript / Vue 类型检查 |
| `pnpm test`                  | 执行测试                  |
| `pnpm vitest run <测试文件>` | 执行指定测试              |
| `pnpm build`                 | 生成生产构建              |
| `pnpm preview`               | 预览生产构建              |

上传批次数据库集成测试只在显式配置独立本机测试库 `UPLOAD_TEST_DATABASE_URL` 时执行，未配置时跳过。该测试会清理测试库数据，请先阅读 `tests/integration/upload-batches.spec.ts` 中的限制。

## 部署

项目的 EdgeOne 测试服和 1Panel 生产发布流程见 [开发说明](docs/开发说明.md#分支与环境)。

构建后启动 Nuxt 服务：

```bash
pnpm build
node .output/server/index.mjs
```

生产环境需注入环境变量并提供 PostgreSQL 和 COS 服务；直接启动构建产物时，应由部署平台注入配置。仓库也提供 `Dockerfile`，镜像默认监听 3000 端口。数据库迁移作为部署步骤单独执行。

部署时将 `NUXT_PUBLIC_SITE_URL` 设置为站点的正式 HTTPS 地址。可选的 `NUXT_PUBLIC_UMAMI_WEBSITE_ID` 留空时关闭 Umami 统计。

旧版 COS 解压回调入口和 NATS 消息处理已移除，不再需要部署 NATS 或配置 COS 工作流回调。管理端继续通过浏览器处理文件、直传 COS 和上传批次确认完成内容入库；历史 COS 资源和阅读接口保持不变，详见 [管理端章节上传](docs/engineering/admin-upload.md)。

## SEO 与站点信息

网站默认名称为 **moelian**，默认简介为：

> moelian，专注百合漫画与小说阅读，陪你在一页页故事里研究一辈子女女关系。

- **默认元信息**：`utils/siteMeta.ts` 统一名称和简介，`app.vue` 输出默认描述、Open Graph、Twitter Card 和 `WebSite` 结构化数据。漫画、小说首页复用同一简介。
- **页面元信息**：作品详情和章节页提供对应的标题与简介；这些页面保留自己的内容描述。
- **规范地址**：页面 canonical 地址由 `NUXT_PUBLIC_SITE_URL` 与当前路径生成，不带查询参数。
- **站点地图**：`/sitemap.xml` 包含漫画、小说、分类入口，以及已发布且未删除的作品和未删除的标签分类页；当前不包含章节阅读页。
- **抓取规则**：`/robots.txt` 声明站点地图，并禁止抓取 `/admin/`、`/login` 和 `/api/`。
- **渲染方式**：普通内容页面使用现有 SSR 策略，管理后台与登录页为客户端渲染。

更换域名后，应检查 canonical、`/robots.txt` 和 `/sitemap.xml` 中的地址是否一致。SEO 元信息、PWA 安装信息与 README 简介应在修改品牌文案时同步维护。

## 目录结构

```text
components/       阅读器、书架、作品详情等组件
pages/            漫画、小说、分类及后台路由
composables/      阅读进度、上传、交互等组合式逻辑
stores/           Pinia 状态
layouts/          页面布局
server/
  api/            请求入口与校验
  service/        业务规则与流程
  repository/     数据查询与持久化
  routes/         robots.txt、sitemap.xml 等站点路由
shared/           前后端共享 DTO、校验与类型
prisma/           数据模型与迁移
public/           Logo、图标、manifest 等静态资源
utils/            通用辅助逻辑
tests/            单元测试与集成测试
```

## 参与贡献

请先阅读 [贡献指南](CONTRIBUTING.md) 和 [开发约定](AGENTS.md)。提交前执行类型检查与相关测试；涉及构建、配置、依赖或服务端运行时的改动还需执行生产构建。

提交信息和 PR 标题、描述使用中文。`main` 通过 PR 合并，`sit` 仅允许管理员直接推送。首次提交前启用提交检查：

```bash
git config core.hooksPath .githooks
```
