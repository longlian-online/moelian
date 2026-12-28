# 数据库与 Prisma 迁移契约（`@moelian/db`）

修改 `packages/db/prisma/schema.prisma`、新建迁移、维护分区表或执行数据库运维命令前读本文件。

## 专题路由

- [analytics.md](../engineering/analytics.md) — 改动 `AnalyticsWorkMetric` / `AnalyticsKeywordMetric` 多粒度预聚合表或回填迁移之前
- [analytics-partitioning.md](../engineering/analytics-partitioning.md) — 改动 `AnalyticsEvent` 表结构、新建或续建月度分区或排查阅读统计分区裁剪之前

## Schema 与迁移纪律

- **前向迁移不篡改历史**：修改表结构时同步更新 `packages/db/prisma/schema.prisma` 并创建新迁移；严禁编辑已应用或已提交的历史迁移文件来伪造状态。
- **资源引用显式建模**：业务模型使用 `Resource` 时必须声明指向 `Resource.id` 的外键引用字段（多个资源位分列），不得以 `key`、URL 或对象存储元数据副本代替；资源绑定、替换与孤儿 GC 回收约定见 [api.md](./api.md)。
- **上线安全审查**：每条新迁移必须显式评估存量数据兼容、空值与默认值、索引与唯一约束、大表锁超时（`lock_timeout`）及失败回滚路径；跨端上线须保持向后兼容（先增后删，遵循 [deployment.md](../engineering/deployment.md) 串行发布顺序）。
- **危险操作授权红线**：操作生产/SIT 数据库或运行清空、重建、覆盖数据的命令前必须获得用户明确授权；本地重置（`pnpm db:reset` / `pnpm dev --reset`）受 `packages/db/src/local-guard.ts` 白名单保护，仅允许本机本地库。
- **生成产物边界**：`packages/db/src/generated/prisma/` 由 `pnpm db:generate` 生成维护，禁止手改。

## `AnalyticsEvent` 分区表 Prisma 漂移红线

`AnalyticsEvent` 为 PostgreSQL 原生月度 `RANGE` 分区表，但 Prisma Schema 仅声明父表、无法原生建模子分区。执行 `prisma migrate dev` 或 `prisma migrate diff` 后，**必须逐行人工审查生成的 SQL，严禁接受任何针对 `AnalyticsEvent_*` 子分区表的 `DROP TABLE` 或结构修改语句**（详见 [analytics-partitioning.md](../engineering/analytics-partitioning.md)）。

## 客户端会话、共享辅助与表写归属

- **UTC 会话一致**：`packages/db/src/client.ts` 的 `createPrismaClient` 默认注入 `-c timezone=UTC`，确保 PostgreSQL 连接会话与 Prisma UTC 语义一致；按北京时间自然日/月分组时在 SQL 层显式 `AT TIME ZONE ${SITE_TIME_ZONE}`。
- **共享查询过滤器**：模糊匹配与排除条件统一复用 `@moelian/db` 导出的 `containsFilter` 与 `notFilter`，避免产生 `{ contains: undefined }` 空过滤对象或无意义 `LIKE '%%'`。
- **表写归属矩阵**：每张活跃主表在 `@moelian/api` 内保持单一模块写归属，投稿流程由 `works` 写入作品、由 `chapters` 写入章节，作品标签关系由 `works` 与 `tags` 维护（由 `tests/lint/api-architecture.spec.ts` 强制校验）；新增模型时同步在归属矩阵登记，见 [api.md](./api.md)。软删除可复用唯一标识（如 `Admin.username`、`User.email`）统一采用 PostgreSQL 部分唯一索引（`WHERE deleted_at IS NULL`）表达。
- **迁移单测覆盖**：新增复杂数据迁移或结构变更时，在 `packages/db/tests/` 基于 PGlite 编写迁移回放测试验证空库与存量数据路径。
