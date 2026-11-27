# 读者分类标签与结局采集

漫画和小说阅读器在当前可阅读章节列表的首章与末章读到底后，展示轻量、可跳过的分类补充卡片，匿名收集读者的题材与结局判断，并在管理后台按作品与采集场景汇总，供维护者人工补打正式标签时参考。

## 采集场景与规则

场景由服务端结合作品连载状态与当前可阅读（已发布、未删除、资源就绪）章节列表顺序独立判定，不信任前端声明：

| 场景（`ReaderClassificationScene`） | 触发条件                           | 题材标签 | 结局（`HE` / `BE`） |
| ----------------------------------- | ---------------------------------- | -------- | ------------------- |
| `FirstChapter`                      | 多章作品（连载或已完结）的首章     | 1–3 个   | 不展示、不接受      |
| `SerialLatestChapter`               | 连载作品当前末章（含单章连载作品） | 1–3 个   | 不展示、不接受      |
| `CompletedLastChapter`              | 已完结作品末章（含单章已完结作品） | 1–3 个   | 单选 1 个           |

- 候选分类复用 `GET /api/web/tag/all`，由名称分离 `HE` / `BE` 结局候选与题材候选，不硬编码候选 ID；若站内尚未建齐 `HE` 与 `BE`，已完结末章不展示结局区，允许仅提交题材标签。
- 前端仅在服务端确认成功后，按 `${workId}:${chapterId}:${scene}` 记录本地已提交状态，刷新或回看同一入口不再反复邀请；首章提交不影响末章，连载增章或转完结后可在新场景继续参与。
- 提交记录写入 PostgreSQL `ReaderClassificationSubmission` 与 `ReaderClassificationSubmissionTag`（迁移 `20261127100000_add_reader_classification`），`request_id` 唯一索引保证网络重试幂等，同 ID 不同载荷返回 HTTP `409`。历史提交的场景快照不会随作品后续完结改变。

## 后台汇总

- 管理接口：`GET /api/admin/work/:id/reader-classification`（受 `/api/admin` 登录态保护，返回 `Cache-Control: private, no-store`）。
- 作品管理页 `/admin/works` 操作列提供「读者分类」入口，展示各场景有效提交数、完结末章 `HE`/`BE` 次数与各题材标签分场景统计；正式作品标签仍由人工维护，不自动修改。

## 接口限流

`POST /api/web/reader-classification` 直接纳入 `nuxt.config.ts` 中 `nuxtApiShield.routes`（同一 IP 每 600 秒最多 5 次，超限封禁 600 秒并返回 HTTP `429` 和 `Retry-After`），与 `/api/web/feedback` 各自按路由路径独立计数。

反向代理部署时的 `X-Forwarded-For` 信任配置与意见反馈共用 `NUXT_NUXT_API_SHIELD_SECURITY_TRUST_X_FORWARDED_FOR` 和 `NUXT_NUXT_API_SHIELD_SECURITY_TRUSTED_PROXY_HOPS`，详见 [意见反馈文档](./feedback.md)。
