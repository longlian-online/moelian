# AnalyticsEvent 月分区

迁移 `20261118090000_partition_analytics_event` 将 `AnalyticsEvent` 按 `received_at` 的北京时间自然月分区。历史月份从已有最早事件所在月开始覆盖，空表从 2026 年 11 月开始，预建至 2027 年 12 月（上界为 `2028-01-01 00:00:00+08:00`）。保留原数据、事件 ID、自增序列及现有索引，主键调整为 `(id, received_at)`。应用仍读写同名父表，SQL 和统计口径保持不变。

部署前备份数据库并确认事件表体积，选择可接受短暂停写的维护窗口，再运行 `pnpm prisma migrate deploy`。该迁移在一个事务内锁表、复制数据并重建索引，期间会阻塞事件表读写；耗时取决于数据量，应先在测试环境确认。事务执行失败时表结构和数据切换回滚，排除错误后按 Prisma 迁移恢复流程处理，不要直接手工删除旧表重跑。代码回退无需立即反向搬表，原有查询和写入兼容分区后的父表。

迁移不会自动执行历史清理，也没有 DEFAULT 分区或自动续建任务。需在 2027 年底前通过新迁移续建后续月份；没有对应分区的事件会写入失败。例如续建 2028 年 1 月：

```sql
CREATE TABLE "AnalyticsEvent_202801" PARTITION OF "AnalyticsEvent"
  FOR VALUES FROM ('2028-01-01 00:00:00+08:00')
             TO ('2028-02-01 00:00:00+08:00');
```

看板和停留时长查询按时间范围裁剪月份；累计访问量仍跨月份按现有索引聚合，完读率仍允许跨月完成。

## 验证

`tests/unit/server/service/analytics.spec.ts` 通过真实 SQL 迁移建立分区表，覆盖原有统计口径、月界和年界路由、跨月完读、跨月时长及执行计划裁剪。`tests/unit/server/migrations/analyticsPartitions.spec.ts` 在内存 PostgreSQL 中验证空表及历史数据迁移、自增序列衔接和分区覆盖范围，不连接业务数据库。
