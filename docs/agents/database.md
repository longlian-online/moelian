# 数据库与 Prisma 迁移契约（`@moelian/db`）

修改 Prisma Schema / 数据契约、新建迁移、维护分区表或执行数据库运维命令前读本文件。

## 专题路由

- [analytics.md](../engineering/analytics.md) — 改动 `AnalyticsWorkMetric` / `AnalyticsKeywordMetric` 多粒度预聚合表或回填迁移之前
- [analytics-partitioning.md](../engineering/analytics-partitioning.md) — 改动 `AnalyticsEvent` 表结构、新建或续建月度分区或排查阅读统计分区裁剪之前

## Schema 与迁移纪律

- **前向迁移不篡改历史**：修改表结构时同步更新 `packages/db/contract/*.prisma`、运行 `pnpm db:contract:emit` 并通过 `pnpm db:plan`（`prisma migration plan`）规划新迁移包；应用迁移执行 `pnpm db:migrate`（`prisma db migrate --no-advance-ref`），状态与库签名校验执行 `pnpm db:status` / `pnpm db:verify`；严禁编辑已应用或已提交的历史迁移包来伪造状态。后续新增 `@@index` / `@@check` 统一使用 Prisma 8 原生 `name:` 参数（存量 `map:` 保持不动以避免无意义改名迁移）。
- **生产策略与签名护栏**：`packages/db/migrations/app/refs/prod.json` 锁定生产仅允许 `migrate` 且禁止数据丢失（`data-loss-forbidden`）；`createPrismaClient` 默认启用 `verifyContractSignature: 'onFirstUse'` 并在 `DbModule` 接入后端日志器，存量库接入前须先经 `prisma db verify --schema-only` 与 `prisma db sign --no-advance-ref` 核验签名。
- **资源引用显式建模**：业务模型使用 `Resource` 时必须声明指向 `Resource.id` 的外键引用字段（多个资源位分列），不得以 `key`、URL 或对象存储元数据副本代替；资源绑定、替换与孤儿 GC 回收约定见 [api.md](./api.md)。
- **上线安全审查**：每条新迁移必须显式评估存量数据兼容、空值与默认值、索引与唯一约束、大表锁超时（`lock_timeout`）及失败回滚路径；跨端上线须保持向后兼容（先增后删，遵循 [deployment.md](../engineering/deployment.md) 串行发布顺序）。
- **危险操作授权红线**：操作生产/SIT 数据库或运行清空、重建、覆盖数据的命令前必须获得用户明确授权；本地重置（`pnpm db:reset` / `pnpm dev --reset`）受 `packages/db/src/local-guard.ts` 白名单保护，仅允许本机本地库。
- **生成产物边界**：`packages/db/src/generated/prisma8/`（`contract.json` 与 `contract.d.ts`）由 `pnpm db:contract:emit` 生成并随仓库提交维护，禁止手改；`packages/db/migrations/` 由 Prisma 8 迁移工具链维护，手工修改 `migration.ts` 后须执行 `node <迁移目录>/migration.ts` 自生成 `ops.json` 与 `migration.json`。

## 契约文件组织与拆分原则

Prisma 8 多文件 PSL 共享同一张全局符号表、无可见性隔离，最终编译为同一份确定性的 `contract.json`（调整模型所在文件零迁移、零重签成本）。拆分 `.prisma` 文件的唯一衡量依据是**最小化人与 AI 定位、理解与修改数据契约的总认知成本**，按以下三条约束判定：

- **共变局部性（第一权重）**：常因同一业务需求或数据不变量一起变更、一起审阅的模型落在同一文件。主表、从属表、关联桥表与单域独占枚举保持同文件内聚，禁止按技术类型拆出 `enums.prisma` 或 `models/` 子目录；外键引用方向不等价于共变（被多域引用的基础资产表如 `Resource` 独立归域），优先以 `@moelian/api` 表写归属作为边界信号。
- **零猜测寻址（第二权重）**：看到任意模型名或后端写归属模块名，无需查文档即可定位所属文件。优先复用与写归属模块一致的域文件命名；宁可保留体量较小但语义精确的域文件，禁止用 `common.prisma`、`misc.prisma`、`system.prisma` 等杂物间文件混装互不共变的小表。
- **扁平粒度与 Prisma 8 底座**：采用单层扁平 `*.prisma` 目录并通过显式 glob 接入 `prisma.config.ts`（生成产物独立输出至 `src/generated/prisma8/`），文件数控制在可一屏扫完的区间；因 `capabilities {}` 全契约唯一，由独立的 `base.prisma` 承载全局能力声明与跨多域 `model mixin`，不混入业务模型；每个成员文件首行须声明 `// use prisma-8` 并以单测校验防静默漏编。
- **新增模型落位判定**：先判断新模型是否与现有某文件内的表经常在同一变更中共变；是则并入该文件，否则按所属域或写归属模块名新建独立 `*.prisma`。

## `AnalyticsEvent` 分区表 Prisma 漂移红线

`AnalyticsEvent` 为 PostgreSQL 原生月度 `RANGE` 分区表，`packages/db/contract/analytics.prisma` 仅声明父表，基线迁移通过 `rawSql` 建立分区父表与 15 个初始分区（后续月度分区由定时任务续建）。执行 `prisma migration plan` 后，**必须审查生成的 `migration.ts`，严禁对 `AnalyticsEvent_*` 子分区表生成 `DROP TABLE` 或破坏性修改**（详见 [analytics-partitioning.md](../engineering/analytics-partitioning.md)）。

## 客户端会话、共享辅助与表写归属

- **UTC 会话一致**：`packages/db/src/client.ts` 的 `createPrismaClient` 默认注入 `-c timezone=UTC`，确保 PostgreSQL 连接会话与 Prisma UTC 语义一致；按北京时间自然日/月分组时在 SQL 层显式 `AT TIME ZONE ${SITE_TIME_ZONE}`。
- **共享查询辅助与锁选型**：软删条件复用 `notDeleted`，顶层计数直接使用原生 `.aggregate((a) => ({ count: a.count() }))`，模糊匹配复用 `toContainsIlikePattern` / `escapeLikePattern`，原生 SQL 参数与片段复用 `pgDateParam` / `pgIntArrayParam` / `pgTextArrayParam` / `sqlFragment` / `joinSql` / `pgIdent`；父表常规写锁默认 `.forNoKeyUpdate()`，涉及阻塞子表外键 `FOR KEY SHARE` 校验不变量或改写 `UNIQUE` 键列时显式使用 `.forUpdate()`。
- **表写归属矩阵**：每张活跃主表在 `@moelian/api` 内保持单一模块写归属（由 `tests/lint/api-architecture.spec.ts` 强制校验）；新增模型时同步在归属矩阵登记，见 [api.md](./api.md)。软删除可复用唯一标识（如 `Admin.username`、`User.email`）统一采用 PostgreSQL 部分唯一索引（`WHERE deleted_at IS NULL`）表达。
- **迁移单测覆盖**：新增复杂数据迁移或结构变更时，在 `packages/db/tests/` 基于 PGlite 编写迁移回放测试验证空库与存量数据路径。
