# 作品阅读指标与排行榜

## 统计口径

以 AnalyticsEvent.received_at 归属事件。HOUR 的周期起点是 UTC 整点，DAY 的周期起点是北京时间自然日零点（对应前一天 16:00 UTC）。时间范围含起点、不含终点。作品详情访问、章节打开、章节读完分别累计，不跨指标相加。小时和日汇总共用 WorkMetricBucket，以粒度、周期起点和作品 ID 为主键，三个计数使用 bigint，记录更新时间。

## 实施顺序

1. 新增 Prisma 模型及增量迁移。数据库聚合按范围替换汇总，在同一事务中取得事务级互斥锁、清理旧行并写入新值。对空时段、晚到事件和重复运行验证最终计数。
2. Nitro 任务 `work_metrics` 由 `5 * * * *` 每小时触发，处理上一完整小时，从当天各小时重算 DAY。北京时间 05:05 的同一次调度先提交当天 04:00 至 05:00 的汇总，再从原始事件重算并覆盖昨天的小时及日统计。两个窗口分别提交，失败的窗口在下一小时重试。启动补算失败时，下一轮先补算再运行小时增量。
3. 启动时从最近 48 小时起点所在的北京时间自然日零点开始，逐日补算到可汇总的最后一个整点。保留最近 72 小时的小时统计，长期保存日统计。按北京时间日期范围提供历史回填入口，按日提交，当前日最多算到最近完成的整点。
4. 热榜读取以当前时间减去 5 分钟后向下取整的整点为终点，读取向前 24 个整小时，分别汇总章节打开和读完，依次按打开次数、读完次数、最新公开章节时间和作品 ID 降序。详情页继续过滤类型、排除自身并取 4 部，联想推荐最多 5 部。公开、未删除作品可按近期更新补足名额。
5. 日榜读取单个北京时间自然日，周榜从周一起算，月榜从每月一日起算。未来正式榜只计有章节访问的作品，各窗口对 DAY 行求和。历史榜从原始数据完整覆盖的月份开始。完读次数按到达章节末尾的事件独立计数，周月完读率按匹配的阅读尝试另算。此次交付汇总数据与现有榜单切读，周月榜页面另行开发。

## 上线与验证

发布前先应用迁移，按原始流水可用日期回填日统计与最近 72 小时，再核对跨日、跨月和完读次数后切换应用。汇总尚未写入时，推荐查询会按公开作品的更新时间补足。对账按相同事件时间范围、作品和事件类型比较原始计数和汇总。修复历史偏差可按日重新执行回填。回退应用时保留汇总表及原始流水。

本地使用隔离数据库验证迁移、覆盖重跑、过期清理、小时跨日和日汇总，检查读取路径与零访问补足。运行项目静态检查、相关测试、全量测试、生产构建和差异检查。生产迁移与生产回填作为部署步骤。Nitro 的 Cron 按进程时区触发，UTC 和北京时间的每小时第 5 分钟一致。汇总窗口和每日校准按北京时间计算。

## 回填与对账命令

在维护机配置目标 PostgreSQL 连接，通过 psql 执行以下命令。两个日期均包含在范围内。历史日逐日提交，中断后从最后一日重新执行即可。首次切读前覆盖所需历史区间及最近 72 小时。优先对已结束并完成校准的日期做对账，当前日需等到小时任务提交。

```sh
psql -X -v from_date=2026-11-01 -v to_date=2026-11-30 -f script/backfill-work-metrics.sql
psql -X -v from_date=2026-11-01 -v to_date=2026-11-30 -f script/check-work-metrics.sql
```

对账结果每行列出有差异的作品、统计粒度、北京时间周期起点及三项原始和汇总计数，零行表示指定范围内的日汇总和最近 72 小时内的小时汇总一致。日期按北京时间输入，颠倒或未来日期会报错。超过 48 小时的中断或已归档日期出现晚到流水时，按受影响的日期回填。

## 实施文件

| 文件                                                                                 | 职责                                         |
| ------------------------------------------------------------------------------------ | -------------------------------------------- |
| `prisma/schema.prisma` 和新增迁移                                                    | 建立汇总表及事务化的范围重算函数             |
| `server/repository/work-metrics.ts`                                                  | 由 Prisma 调用数据库重算函数                 |
| `nuxt.config.ts`、`server/tasks/work_metrics.ts` 和 `server/service/work-metrics.ts` | 注册 Nitro 任务，执行增量、校准和重试        |
| `server/plugins/work-metrics.ts`                                                     | 生产进程启动时补算最近日期                   |
| `server/repository/work-search.ts`                                                   | 详情页榜单、搜索页榜单和联想推荐读取小时汇总 |
| `script/backfill-work-metrics.sql`、`script/check-work-metrics.sql`                  | 按日期回填和对账                             |
| `tests/integration/work-metrics.spec.ts` 与服务端单测                                | 验证覆盖、并发和时间边界                     |

## 数据库集成测试

PR 检查会创建并迁移独立的 PostgreSQL 17 测试库。本地首次初始化数据卷时，`pnpm run db:up` 会创建该库。已有数据卷可运行下列命令补建隔离库。测试开始时会清空该库的事件、汇总和作品数据。

```sh
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U moelian -d postgres < docker/postgres/init-test-db.sql
export WORK_METRICS_TEST_DATABASE_URL="postgresql://moelian:moelian@127.0.0.1:${MOELIAN_DB_PORT:-5432}/moelian_metrics_test"
DATABASE_URL="$WORK_METRICS_TEST_DATABASE_URL" pnpm exec prisma migrate deploy
pnpm exec vitest run tests/integration/work-metrics.spec.ts
```

## 运维与扩展

- 开发环境通过回填脚本生成热榜所需汇总。生产部署中每个应用副本都会调度和启动补算，PostgreSQL 事务级互斥锁串行执行，副本增加时会重复扫描。
- 公开接口如需返回聚合计数，使用十进制字符串保留完整的 `bigint` 精度。按作品查询趋势上线时，再用执行计划评估 `(period_type, work_id, period_start)` 索引。
- 聚合函数的后续变更通过新迁移执行 `CREATE OR REPLACE FUNCTION`。历史迁移用于还原已部署的数据库结构。
