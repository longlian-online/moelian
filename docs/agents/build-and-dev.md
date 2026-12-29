# 开发环境、构建与静态门禁

安装依赖、启动本地/SIT 开发环境、处理生成产物或执行构建与静态检查前读本文件。完整脚本清单以根 [package.json](../../package.json) 为准。

## 运行时与初始化

- **版本强校验与跨平台基础**：Node 版本以 [.node-version](../../.node-version) 为准（[package.json](../../package.json) 的 `engines.node` 约束 `>=26.0.0`），pnpm 版本以 `packageManager` 为准（pnpm 12 自动接管），[pnpm-workspace.yaml](../../pnpm-workspace.yaml) 启用 `engineStrict: true`。根目录 [.gitattributes](../../.gitattributes) 统一文本文件 LF 换行；执行 `pnpm dev doctor` 可核对本机 Node / pnpm 与期望版本偏差及 Windows 软链状态。
- **安装与准备（免 Docker）**：仅改前端、跑 `pnpm check` 与常规 `pnpm test` 无需 Docker。执行 `pnpm install` 会通过 `prepare` 自动激活 Lefthook Git 钩子、生成 Prisma Client 并准备 Nuxt 类型。缺少生成产物时运行 `pnpm prepare`（或单独执行 `pnpm db:generate` 与 `pnpm -F @moelian/main exec nuxt prepare`）。
- **工具维护的生成产物**：`packages/db/src/generated/prisma/`、`apps/admin/src/routeTree.gen.ts`、`.nuxt/`、`.output/`、`dist/` 与 `node_modules/` 均由工具生成维护，禁止手工编辑。

## 本地与多环境开发编排（`pnpm dev`）

统一通过 `pnpm dev`（[scripts/dev.mts](../../scripts/dev.mts)）启动本地栈，应用选择（`--api` / `--admin` / `--main` / `--all`）与环境来源（`-e mock | env | <name>`）彻底正交，代码不硬编码任何环境名；常用模式见 `pnpm dev --help`：

| 场景                           | 命令                                                             | 关键行为                                                                                                                                                      |
| ------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 交互式两步选择                 | `pnpm dev` / `pnpm dev -e <name>`                                | TTY 下先多选 `api/admin/main`，再从内置 `mock` + 自动扫描到的 `.env` 与 `.env.<name>.local` 中单选（自动记忆到 `.local/dev-state.json`）                      |
| 零配置本地全栈（默认 mock）    | `pnpm dev --api --admin` / `pnpm dev --all`                      | 默认 `-e mock`，完全忽略所有 `.env*`：拉起本地 PG 17（`:55432`）、同步迁移、空库幂等灌入 `moelian_admin / Moelian.Dev2026` 与样板数据、启用 `.local/storage/` |
| 按环境文件启动（含 `--api`）   | `pnpm dev --api --admin -e env` / `-e <name>`                    | 严格 SSOT 全量透传 `.env` 或 `.env.<name>.local`（不静默回退）；compose 端口自动起容器，非本地 DB 自动锁死迁移/重置，前端接线至本地 API                       |
| 纯前端连远端 API（免 `--api`） | `pnpm dev --main -e <name>` / `pnpm dev --admin -e <name>`       | 免 Docker 与 DB/COS 密钥，按 `NUXT_PUBLIC_API_BASE_URL` / `VITE_API_BASE_URL` 经开发态 `/api` 同源代理转发至远端 API                                          |
| 仅启动本地 API                 | `pnpm dev --api`                                                 | 本地 PG 17 + API 服务 + Scalar `/docs`                                                                                                                        |
| 辅助运维                       | `pnpm dev doctor` / `pnpm dev down` / `--reset` / `--no-gateway` | 环境体检与发现清单 / 停容器（PG + Redis + Caddy）/ 重建本地库（仅本地 DB + `--api` 允许）/ 跳过 OrbStack HTTPS 网关                                           |

- **OrbStack 网关、跨平台降级与运行期日志**：macOS 安装 OrbStack 时自动挂载绿锁 `https://*.moelian.orb.local`，Linux / Windows（Docker Engine / Docker Desktop）及无 OrbStack 环境优雅降级至 `localhost` 端口并按平台输出容器安装指引；运行期采用静默启动 + 源头降噪 + 单键聚焦切换（`a`/`1`/`2`/`3`/`e`/`r`/`u`/`c`/`h`/`q`），完整原始日志同步写入 `.local/logs/{api,admin,main}.log`。
- **环境变量红线**：自定义环境通过根目录 `.env`（`-e env`）或任意 `.env.<name>.local`（`-e <name>`，如 `.env.sit.local` / `.env.pre.local` / `.env.uat.local`）声明，非 dev 专用文件可通过 `MOELIAN_DEV_IGNORE=true` 跳过交互扫描。`compose.yaml` 仅限本地开发。严禁读取、修改或提交本地真实 `.env` / `.env.*` 文件。
- **独立数据库命令**：支持 `pnpm db:up`、`pnpm db:down`、`pnpm db:migrate`、`pnpm db:seed`、`pnpm db:reset`、`pnpm db:status`。

## 静态门禁与生产构建

- **全量静态门禁**：`pnpm check` 依次执行：
  1. `fmt:check`（Oxfmt，2 空格、`printWidth: 100`、LF）
  2. `spell`（CSpell 全仓拼写检查，专有词条维护在 `.cspell/project-words.txt`）
  3. `lint`（`oxlint-vize --type-aware --deny-warnings`，含 Type-Aware、Vize Vue 模板、跨端边界与自定义架构规则）
  4. `typecheck`（TS 6 含 `apps/main` `vue-tsc -b` + TS 7 原生 `tsc -b`）
  5. `knip`（拦截死文件、死导出、死依赖与无效 catalog 条目）
  6. `changelog:check`（校验 [apps/main/CHANGELOG.md](../../apps/main/CHANGELOG.md) 格式合规且顶部版本节与 `apps/main/package.json#version` 一致）
- **格式与 Lint 修复纪律**：排版用 `pnpm fmt`；Lint 告警须理解根因后手动修复，禁止盲跑 `oxlint --fix`。
- **生产构建与烟测**：涉及构建、配置、依赖或服务端运行时，按影响范围执行：

```bash
pnpm build:api && node apps/api/tests/smoke/production-boot.mjs
pnpm build:admin
pnpm build:main
```

三端容器构建、EdgeOne Makers 配置与 CI/CD 流水线见 [deployment.md](../engineering/deployment.md)。
