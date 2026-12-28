# 仓库架构与工作区边界

Moelian 是面向百合漫画与小说阅读的多运行时 Monorepo，由 3 个独立应用与 3 个内部共享包组成。改动工作区职责、跨包导入或依赖目录前读本文件。

## 工作区职责与专属契约

| 工作区                   | 包名                     | 定位与运行时边界                                                                                                                                                                                              | 专属契约                                                      |
| ------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `apps/main`              | `@moelian/main`          | 公开阅读主站（Nuxt 4 + Vue 3 + Vuetify 4 SSR）；无数据库连接、无服务端密钥、无 `/admin` 或 `/login` 路由，公开数据与 SEO 路由消费 `@moelian/contracts/public`，浏览器端读者账号消费 `@moelian/contracts/user` | [main.md](./main.md)                                          |
| `apps/admin`             | `@moelian/admin`         | 独立内容管理后台（Vite + React 19 + HeroUI v3 + TanStack CSR SPA）；无 SSR、无 DB、无服务端密钥，不自行引入通用角色权限分支（除非需求明确要求）                                                               | [admin.md](./admin.md)                                        |
| `apps/api`               | `@moelian/api`           | 唯一后端服务（NestJS 12 + oRPC v2 + PostgreSQL 17 + Redis 7 + COS + Winston + OTel v3）；承接全部业务接口、鉴权、对象存储签名、定时任务与可观测性                                                             | [api.md](./api.md)                                            |
| `packages/contracts`     | `@moelian/contracts`     | 零构建纯同构接口契约、错误表、站点时区与请求体上限单一真源                                                                                                                                                    | [contracts.md](./contracts.md)                                |
| `packages/db`            | `@moelian/db`            | Prisma 7 Schema、迁移与数据库客户端封装（含 UTC 会话注入与本地护栏）                                                                                                                                          | [database.md](./database.md)                                  |
| `packages/upload-engine` | `@moelian/upload-engine` | 跨端漫画/小说预处理（`client` / `core`）与对象存储编排引擎（`server`）                                                                                                                                        | [upload-and-storage.md](../engineering/upload-and-storage.md) |

顶层工程目录：`lint/` 承载 Oxlint 分域规则与跨包边界配置；`scripts/` 承载本地开发编排、Seed 与准备脚本；`tests/` 承载跨包边界、规则、脚本与文档完整性测试；`.agents/skills/` 承载可复用的过程式项目 Skill。

## 跨包依赖方向与边界红线

精确拦截规则以 [lint/boundaries.mts](../../lint/boundaries.mts)（单测见 [tests/lint/boundaries.spec.ts](../../tests/lint/boundaries.spec.ts)）为唯一执行真源。跨工作区导入一律使用工作区包名（`@moelian/*`），禁止跨工作区相对路径：

```text
apps/main  ──▶ @moelian/contracts/{public,user,common,errors}  （apps/main/server 仅限 public/common/errors）
            └─▶ @moelian/upload-engine/{reader,cover}（仅投稿中心）
apps/admin ──▶ @moelian/contracts/{auth,admin,common,errors}, @moelian/upload-engine/{client,core}
apps/api   ──▶ @moelian/contracts/*, @moelian/db, @moelian/upload-engine/{core,server}
packages/upload-engine ──▶ @moelian/contracts/{admin,auth,common,errors,public}
```

- **`apps/main`**：隔离 `@moelian/db` / Prisma、`@moelian/contracts/{admin,auth}`、上传引擎除 `reader` 和 `cover` 以外的入口及其他应用；`apps/main/app/`、`apps/main/shared/` 与 `apps/main/server/` 按向隔离（`shared/` 禁止导入前后端模块），且 `apps/main/server/` 禁止导入 `@moelian/contracts/user`。
- **`apps/admin`**：隔离 `@moelian/db`、`@moelian/contracts/{public,user}`、`@moelian/upload-engine/server`、Vue/Nuxt/NestJS 运行时与 `node:*`。
- **`packages/contracts` 与 `packages/db`**：二者双向隔离，且均不得反向依赖 `apps/*`。
- **配置与密钥隔离**：仅可公开值放入 `runtimeConfig.public` 或 `VITE_*`；数据库、Redis、JWT、SMTP 与 COS 长期密钥严格保留在 `apps/api` 私有环境变量中。

## 依赖准入纪律

1. 新增依赖前，先核实已有依赖与语言/平台内建能力无法满足需求，并在说明中列出引入理由以及对客户端体积或服务端兼容的影响。
2. 依赖版本统一沉淀至 [pnpm-workspace.yaml](../../pnpm-workspace.yaml) 对应的语义 `catalog`，工作区 `package.json` 以 `catalog:<group>` 引用，并按需显式维护 `allowBuilds`。
3. 删除依赖或导出后运行 `pnpm knip`（配置见 [knip.config.mts](../../knip.config.mts)），确保无残留死依赖或无效 catalog 条目。
