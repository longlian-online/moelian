# 作品阅读指标与榜单

## 设计拆分

按当前规模基线（见 [scale-and-principles.md](./scale-and-principles.md)），把「实时 24 小时热榜」与「历史日/周/月统计」拆开，各自保持最简实现：

1. **大家都在看（近 24 小时）**：直接从已按月分区的 `AnalyticsEvent` 查最近 24 小时的 `chapter_view` 与 `chapter_complete`，一次排序所有公开未删除作品并在进程内存中缓存 **60 分钟**（复用单个 `inFlight` 避免过期瞬间并发穿透）。搜索页、详情页（按类型过滤并排除自身，取前 4）与搜索框下拉推荐（跨类型前 5）共用同一份内存排序，零小时桶、零冷启动空白期。
2. **历史日汇总（`WorkDailyMetric`）**：为后续跨月日榜、周榜、月榜沉淀数据。以 `(stat_date, work_id)` 为主键，记录北京时间自然日的 `detail_views`、`chapter_views`、`chapter_completions`。Nitro 定时任务 `work_metrics` 每小时 `:05` 触发，入口处判断仅在北京时间 `05:05`（全站最低谷）汇总昨日一整天数据，与容器进程时区解耦；同一事务内删旧插新，重跑幂等。

## 上线与历史回填

应用 Prisma 迁移（`pnpm exec prisma migrate deploy`）后即可直接上线应用，24 小时热榜不依赖历史回填即可正常出榜。需要为后续日/周/月榜补齐历史数据时，按北京时间日期范围执行一次回填脚本（包含两端，仅允许已结束的历史自然日）：

```sh
psql -X -v from_date=2026-11-08 -v to_date=2026-11-30 -f script/backfill-work-metrics.sql
```

若某日凌晨任务因停机或故障漏跑，用相同命令重跑该日即可幂等覆盖。

## 相关文件

| 文件                                                               | 职责                                           |
| ------------------------------------------------------------------ | ---------------------------------------------- |
| `prisma/schema.prisma` 与 `20261201050000_add_work_daily_metrics`  | 建立 `WorkDailyMetric` 日汇总表                |
| `server/repository/work-search.ts`                                 | 近 24 小时热度直查与 60 分钟进程内存缓存       |
| `server/repository/work-metrics.ts`                                | 按北京时间自然日事务覆盖写入 `WorkDailyMetric` |
| `server/service/work-metrics.ts` 与 `server/tasks/work_metrics.ts` | 北京时间每日 05:05 汇总昨日作品日指标          |
| `script/backfill-work-metrics.sql`                                 | 历史日期一次性回填或漏跑补算                   |
