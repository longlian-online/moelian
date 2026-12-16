# Moelian

面向百合漫画与小说阅读的 Monorepo 仓库：公开阅读主站（`apps/main`）、独立管理后台（`apps/admin`）与唯一后端服务（`apps/api`）。

## Agent Docs

### 工程与流程

- [architecture.md](./docs/agents/architecture.md) — 改动工作区边界、跨包依赖方向、包职责或引入新依赖之前
- [build-and-dev.md](./docs/agents/build-and-dev.md) — 安装、启动 `pnpm dev` / SIT、处理生成产物、跑 `pnpm check` 或生产构建之前
- [code-style.md](./docs/agents/code-style.md) — 编写代码、类型派生、`readonly`、注释、命名或安全审查之前
- [testing.md](./docs/agents/testing.md) — 选择验证范围、编写或运行 Vitest 单测与 PG/Redis 集成测试之前
- [delivery.md](./docs/agents/delivery.md) — 建分支、提交、开 PR、合 `sit`、报告验证结果或交接发布之前
- [docs.md](./docs/agents/docs.md) — 新增、拆分、迁移或修改 `AGENTS.md`、`docs/` 或根目录文档之前

### 工作区与跨端专题

- [main.md](./docs/agents/main.md) — 改动公开阅读主站（Nuxt 4 / Vue 3 / Vuetify / 阅读器 / SSR / SEO）之前
- [admin.md](./docs/agents/admin.md) — 改动独立管理后台（React 19 / HeroUI v3 / TanStack / 空间稳定 / 拖拽 / 动效）之前
- [api.md](./docs/agents/api.md) — 改动后端服务（NestJS 12 / oRPC v2 / 错误真源 / 定时任务 / 可观测性）之前
- [contracts.md](./docs/agents/contracts.md) — 改动跨端接口契约、错误表、站点时区或请求体上限元数据之前
- [database.md](./docs/agents/database.md) — 修改 Prisma Schema、新建迁移、涉及分区表或操作数据库之前
- [analytics.md](./docs/engineering/analytics.md) — 改动阅读埋点采集、小时/日/周预聚合或管理端统计查询之前
- [user-accounts.md](./docs/engineering/user-accounts.md) — 改动读者账号、单 Cookie 会话、邮箱验证码、SMTP 邮件驱动或端隔离 CORS 之前
- [upload-and-storage.md](./docs/engineering/upload-and-storage.md) — 改动 `@moelian/upload-engine`、章节直传、理图/改字或 COS/本地存储之前
- [deployment.md](./docs/engineering/deployment.md) — 改动 Dockerfile、EdgeOne、CI/CD、环境变量或跨端上线顺序之前

### 产品与规则

- [overview.md](./docs/product/overview.md) — 确认产品定位、零广告承诺、品牌元信息或前后台体验边界之前
- [rules.md](./docs/product/rules.md) — 涉及读者分类/结局采集、意见反馈或核心业务口径之前

## 运行时段约定

- 站点业务时区（`Asia/Shanghai`）下，**21:00–次日 01:00 为阅读高峰期**，**凌晨 05:00 为全天流量最低时段**；清理类与重后台定时任务统一避开高峰期，优先安排在 05:00 附近执行。
