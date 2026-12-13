# 开发环境、构建与静态门禁

安装依赖、启动本地/SIT 开发环境、处理生成产物或执行构建与静态检查前读本文件。完整脚本清单以根 [package.json](../../package.json) 为准。

## 运行时与初始化

- **版本强校验**：Node 版本以 [.node-version](../../.node-version) 为准，pnpm 版本以 [package.json](../../package.json) 的 `packageManager` 为准，[pnpm-workspace.yaml](../../pnpm-workspace.yaml) 启用 `engineStrict: true`。
- **安装与准备**：执行 `pnpm install` 会通过 `prepare` 自动激活 Lefthook Git 钩子、生成 Prisma Client 并准备 Nuxt 类型。缺少生成产物时运行 `pnpm prepare`（或单独执行 `pnpm db:generate` 与 `pnpm -F @moelian/main exec nuxt prepare`）。
- **工具维护的生成产物**：`packages/db/src/generated/prisma/`、`apps/admin/src/routeTree.gen.ts`、`.nuxt/`、`.output/`、`dist/` 与 `node_modules/` 均由工具生成维护，禁止手工编辑。

## 本地与 SIT 开发编排（`pnpm dev`）

统一通过 `pnpm dev`（[scripts/dev.mts](../../scripts/dev.mts)）启动本地栈，常用模式见 `pnpm dev --help`：

| 场景                         | 命令                                                             | 关键行为                                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 零配置本地后台 / 主站 / 全栈 | `pnpm dev --admin` / `--main` / `--admin --main`                 | 零 `.env` 启动：拉起本地 PG 17（`:55432`）与 Redis 7（`:56379`）、同步迁移、空库幂等灌入 `admin / admin123` 与样板数据、启用 `.local/storage/` 本地磁盘存储 |
| 仅启动本地 API               | `pnpm dev --api`                                                 | 本地 PG 17 + API 服务 + Scalar `/docs`                                                                                                                      |
| 本地后端直连 SIT 库与 COS    | `pnpm dev --admin --env sit`                                     | 读取 `.env.sit.local`，强制 COS 驱动，锁定禁止自动迁移与重置                                                                                                |
| 纯前端连远端 SIT API         | `pnpm dev --main --api sit` / `--admin --api sit`                | 免 Docker/DB，经前端同源代理转发至 `SIT_API_URL`                                                                                                            |
| 辅助运维                     | `pnpm dev doctor` / `pnpm dev down` / `--reset` / `--no-gateway` | 环境体检 / 停容器 / 重建本地库（仅 `local` 白名单放行）/ 跳过 OrbStack HTTPS 网关                                                                           |

- **OrbStack 网关**：macOS 安装 OrbStack 时自动挂载绿锁 `https://*.moelian.orb.local`，否则优雅降级至 `localhost` 端口。
- **环境变量红线**：个人本地端口覆写放 `.env.local`；连接远端 SIT 按 `.env.sit.example` 创建 `.env.sit.local`。`compose.yaml` 仅限本地开发。严禁读取、修改或提交本地真实 `.env` 文件。
- **独立数据库命令**：支持 `pnpm db:up`、`pnpm db:down`、`pnpm db:migrate`、`pnpm db:seed`、`pnpm db:reset`、`pnpm db:status`。

## 静态门禁与生产构建

- **全量静态门禁**：`pnpm check` 依次执行：
  1. `fmt:check`（Oxfmt，2 空格、`printWidth: 100`、LF）
  2. `spell`（CSpell 全仓拼写检查，专有词条维护在 `.cspell/project-words.txt`）
  3. `lint`（`oxlint-vize --type-aware --deny-warnings`，含 Type-Aware、Vize Vue 模板、跨端边界与自定义架构规则）
  4. `typecheck`（TS 6 含 `apps/main` `vue-tsc -b` + TS 7 原生 `tsc -b`）
  5. `knip`（拦截死文件、死导出、死依赖与无效 catalog 条目）
- **格式与 Lint 修复纪律**：排版用 `pnpm fmt`；Lint 告警须理解根因后手动修复，禁止盲跑 `oxlint --fix`。
- **生产构建与烟测**：涉及构建、配置、依赖或服务端运行时，按影响范围执行：

```bash
pnpm build:api && node apps/api/tests/smoke/production-boot.mjs
pnpm build:admin
pnpm build:main
```

三端容器构建、EdgeOne Makers 配置与 CI/CD 流水线见 [deployment.md](../engineering/deployment.md)。
