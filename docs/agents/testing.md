# 测试分层与验证策略

选择验证范围、编写单测/集成测试或排查测试环境差异前读本文件。完整 Vitest 工作区项目定义以 [vitest.config.mts](../../vitest.config.mts) 为准。

## Vitest 项目矩阵与常用命令

| 项目名          | 目录范围                                             | 定位                                                       | 常用定向命令                                   |
| --------------- | ---------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------- |
| `main`          | `apps/main/tests/unit/{client,server}/`              | 主站客户端逻辑与轻量 SEO 路由单测                          | `pnpm exec vitest run --project main`          |
| `admin`         | `apps/admin/tests/`                                  | 后台 `happy-dom` + RTL 行为单测                            | `pnpm exec vitest run --project admin`         |
| `api`           | `apps/api/tests/{unit,e2e,integration}/`             | 后端 PGlite 单测、全量契约 E2E 与真实 PG/Redis 集成测      | `pnpm exec vitest run --project api`           |
| `upload-engine` | `packages/upload-engine/tests/{core,client,server}/` | 上传内核、WASM/VFS 客户端与存储编排单测                    | `pnpm exec vitest run --project upload-engine` |
| `contracts`     | `packages/contracts/tests/`                          | 契约 Schema、错误派生与时区原语单测                        | `pnpm exec vitest run --project contracts`     |
| `db`            | `packages/db/tests/`                                 | Prisma 迁移回放、分区迁移、过滤器与本地护栏测试            | `pnpm exec vitest run --project db`            |
| `boundaries`    | `tests/lint/`                                        | 跨包导入边界、自定义 Oxlint 规则、API 架构与文档完整性门禁 | `pnpm exec vitest run --project boundaries`    |
| `scripts`       | `tests/scripts/`                                     | `scripts/dev.mts` 档位解析与 Seed 逻辑单测                 | `pnpm exec vitest run --project scripts`       |

- 定向跑单文件：`pnpm exec vitest run <测试文件路径>`；跨包改动或高风险改动补跑全量 `pnpm test`。
- 后端生产构建烟测：`pnpm build:api && node apps/api/tests/smoke/production-boot.mjs`（验证 `tsdown` 产物预加载 OTel、Scalar 开关、脱敏与 OTLP 三信号导出）。

## 通用测试纪律

- **缺陷回归优先**：修复缺陷时优先编写可复现原问题的回归测试，确认失败后再修复。
- **行为优先于实现细节**：新增 Service、Repository 分支、DTO 校验或复杂 composable/Hook 时补充对应单测，覆盖成功路径与业务异常，断言可观察结果而非脆弱的内部调用序列。

## 分工作区测试约束与环境坑点

### `apps/api`（真实数据库行为优先）

- **PGlite 真实迁移回放**：所有涉及数据库访问的业务单测与 E2E 统一使用 `apps/api/tests/helpers/pglite-db.ts`（`createPgliteTestDb`，基于真实 Prisma 7 客户端 + PGlite 内存 PostgreSQL 回放全量迁移）验证 SQL、CTE、约束与事务；仅 mock 外部基础设施（如 `ObjectStorageService`），禁止 mock `prisma.*` 链式方法或构造伪造 DB 对象。
- **真实 PG 17 集成测试（默认跳过）**：多连接锁竞争、乐观锁、分区与并发集成测试仅在显式设置 `API_TEST_DATABASE_URL` 时执行（配置该变量时 Vitest 自动关闭文件级并行）。测试会清空目标库，**严禁指向开发库**；使用 `compose.yaml` 自动附建的隔离库 `moelian_api_test`，首次运行前先执行迁移：

```bash
DATABASE_URL="$API_TEST_DATABASE_URL" pnpm -F @moelian/db migrate:deploy
API_TEST_DATABASE_URL="postgresql://moelian:moelian@127.0.0.1:55432/moelian_api_test?schema=public" \
  pnpm exec vitest run apps/api/tests/integration/
```

- **真实 Redis 锁集成测试（默认跳过）**：设置 `API_TEST_REDIS_URL` 后执行 `apps/api/tests/integration/redis-locks.spec.ts`，以 8 连接池验证 `@nestjs/locks` 并发契约套件。

### `apps/admin`（`happy-dom` + Testing Library）

- 测试路径与 `src/` 保持 1:1 镜像（`tests/lib/`、`tests/features/<domain>/`、`tests/pages/`）；优先按无障碍角色、标签与用户可见文本断言，不耦合内部类名。
- 页面单测通过 `apps/admin/tests/router-test-helpers.tsx` 直测真实 `*Page` 出口与 `validateSearch`，不为测试拆分 `*PageView`。
- `apps/admin/tests/setup.ts` 全局启用 `MotionGlobalConfig.skipAnimations = true`（规避 `happy-dom` WAAPI mock `cancel()` 后仍派发 `finish` 与未捕获 `AbortError`）；渲染含 `m.*` 的组件单测须外包 `<LazyMotion features={domLayout} strict>`。
- `happy-dom` 内建 `ResizeObserver` 返回 `0×0` 会覆盖 Recharts `initialDimension`，图表渲染单测须在用例中 `vi.stubGlobal('ResizeObserver', undefined)` 并在 `afterEach` 调用 `vi.unstubAllGlobals()` 还原。

### `apps/main`（Nuxt 4 自动导入边界）

- 按端侧边界放 `apps/main/tests/unit/client/`（纳入 `app` tsconfig）与 `apps/main/tests/unit/server/`（纳入 `server` tsconfig）。
- Mock Nuxt 自动导入时拦截 `#app/composables/*` 或 `#app/nuxt`；Nitro 全局工具统一使用 `vi.stubGlobal`。

## 按改动类型选择验收门槛

| 改动类型                           | 必跑验收                                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 常规业务代码改动                   | `pnpm check` + 受影响测试（跨包改动跑全量 `pnpm test`）                                                     |
| 涉及构建、配置、依赖或服务端运行时 | 上述 + 受影响的 `pnpm build:{api,admin,main}` 及 `node apps/api/tests/smoke/production-boot.mjs`            |
| 纯文档改动                         | `pnpm fmt:check` + `pnpm spell` + `git diff --check` + `pnpm exec vitest run tests/lint/agent-docs.spec.ts` |
