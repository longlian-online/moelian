# AnalyticsEvent 分区

迁移 `20261129130000_partition_analytics_event` 将 `AnalyticsEvent` 改为按 `received_at` 的北京时间自然月 `RANGE` 分区，主键调整为 `(id, received_at)`。应用代码仍读写同名父表 `"AnalyticsEvent"`，SQL 与统计口径保持不变。

## 分区结构

- **预建月度分区**：静态预建 `AnalyticsEvent_202611` 至 `AnalyticsEvent_202712`（共 14 个北京时间自然月分区）。
- **兜底分区**：建立 `AnalyticsEvent_default`（`DEFAULT` 分区），避免早期历史数据或到期未续建的新数据写入失败导致接口 500。
- **迁移流程**：事务内设置 `SET LOCAL lock_timeout = '10s'` 并锁表，将原表改名为 `AnalyticsEvent_old`，建立分区父表及各子分区后通过 `INSERT ... SELECT` 迁入原有数据、保留自增序列，删除旧表并统一重建主键与 8 个二级索引，最后执行 `ANALYZE`。

## 部署前检查与窗口

1. 部署前备份数据库，并确认当前事件表数据量以评估维护窗口（锁表期间会短暂阻塞事件表读写；若遇慢查询等锁超时会自动回滚，重试即可）：
   ```sql
   SELECT count(*), min(received_at), max(received_at) FROM "AnalyticsEvent";
   ```
2. 若生产环境迁移账号与应用读写账号分离，应在维护窗口内确认应用角色对新父表 `"AnalyticsEvent"` 具备原有的 `SELECT` / `INSERT` 权限。
3. 失败时整笔事务自动回滚，按 Prisma 迁移恢复流程排查后重跑，切勿直接手工删表。

## 后续续建与 Prisma 注意事项

- 需在 2027 年底前通过新迁移续建 `202801` 及后续月份分区。若已有越界数据落入 `AnalyticsEvent_default`，PostgreSQL 不允许直接创建与其值域重叠的新分区，需先将对应时间段的数据迁出默认分区再建新分区并移回。例如在默认分区尚无 2028 年数据时续建 `202801`：
  ```sql
  CREATE TABLE "AnalyticsEvent_202801" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2028-01-01 00:00:00+08:00')
               TO ('2028-02-01 00:00:00+08:00');
  ```
- **Prisma 漂移警告**：Prisma 8 契约不原生建模 PostgreSQL 分区子表，`packages/db/contract/analytics.prisma` 仅声明父表 `AnalyticsEvent`，基线迁移通过 `rawSql` 建立分区父表与 15 个初始分区。后续执行 `prisma migration plan` 时，务必人工审查生成的 `migration.ts`，**严禁接受针对 `AnalyticsEvent_*` 子分区表的 `DROP TABLE` 或修改语句**。

## 验证

- `packages/db/tests/migrations.spec.ts`：在内存 PostgreSQL（PGlite）中回放 Prisma 8 基线迁移，验证 15 个分区、9 个父索引、北京时间月界与默认分区路由以及复合主键约束。
- `apps/api/tests/unit/modules/analytics.spec.ts` 与 `apps/api/tests/integration/analytics-partitions.spec.ts`：基于真实迁移回放覆盖统计口径、北京时间跨月/跨年边界、跨分区阅读指标聚合，以及 `EXPLAIN (FORMAT JSON)` 分区裁剪。
