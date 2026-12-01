# 作品阅读指标与榜单

## 设计说明

按当前规模基线（见 [scale-and-principles.md](./scale-and-principles.md)），采用「按小时预汇总 + 查询时直接聚合近 24 小时」的最简方案：

1. **小时汇总表（`WorkHourlyMetric`）**：以 `(stat_hour, work_id)` 为主键，记录每个整点小时的 `detail_views`、`chapter_views`、`chapter_completions`。Nitro 定时任务 `work_metrics` 每小时 `:05` 触发，汇总上一整点小时的 `AnalyticsEvent` 数据，同一事务内删旧插新，重跑幂等。
2. **大家都在看（近 24 小时）**：搜索页、详情页（按类型过滤并排除自身，取前 4）与搜索框下拉推荐（跨类型前 5）直接对 `WorkHourlyMetric` 最近 24 小时的桶做 `SUM` 聚合排序，不额外维护进程内存缓存或并发穿透锁。

## 上线与历史回填

应用 Prisma 迁移（`pnpm exec prisma migrate deploy`）后，按北京时间日期范围执行一次回填脚本补齐最近 24 小时及历史数据：

```sh
psql -X -v from_date=2026-11-08 -v to_date=2026-12-01 -f script/backfill-work-metrics.sql
```

若某小时任务因停机或故障漏跑，用相同命令重跑对应日期即可幂等覆盖。

## 相关文件

| 文件                                                               | 职责                                             |
| ------------------------------------------------------------------ | ------------------------------------------------ |
| `prisma/schema.prisma` 与 `20261201050000_add_work_daily_metrics`  | 建立 `WorkHourlyMetric` 小时汇总表               |
| `server/repository/work-metrics.ts`                                | 按整点小时事务覆盖写入 `WorkHourlyMetric`        |
| `server/service/work-metrics.ts` 与 `server/tasks/work_metrics.ts` | 每小时第 5 分钟汇总上一小时作品指标              |
| `server/repository/work-search.ts`                                 | 直接聚合 `WorkHourlyMetric` 近 24 小时数据并排序 |
| `script/backfill-work-metrics.sql`                                 | 历史日期一次性回填或漏跑补算                     |
