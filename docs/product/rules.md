# 核心业务规则与接口口径

涉及读者分类与结局采集、意见反馈隐私与限流规则前读本文件。精确 Schema、字段校验与错误码以 `@moelian/contracts` 对应文件为真源。

## 读者分类标签与结局采集

漫画与小说阅读器在当前可阅读章节列表的首章与末章读到底部后，展示轻量、可跳过的分类补充卡片，匿名收集读者对题材与结局的判断，并在后台汇总供维护者人工补打正式标签时参考（**不自动修改作品正式标签**）。

### 采集场景判定规则

场景由服务端结合作品连载状态与当前可阅读（已发布、未删除、资源就绪）章节顺序独立判定（共享纯函数见 [reader-classification.ts](../../packages/contracts/src/common/reader-classification.ts)），不信任前端声明；单章作品按末章规则处理：

| 场景（`ReaderClassificationScene`） | 触发条件                       | 题材标签 | 结局标签       |
| ----------------------------------- | ------------------------------ | -------- | -------------- |
| `FirstChapter`                      | 多章作品（连载或已完结）的首章 | 1–3 个   | 不展示、不接受 |
| `SerialLatestChapter`               | 连载作品当前末章（含单章连载） | 1–3 个   | 不展示、不接受 |
| `CompletedLastChapter`              | 已完结作品末章（含单章已完结） | 1–3 个   | 单选 1 个      |

- **标签分离方式**：候选标签复用 `GET /public/tags`，由标签的 `kind` 字段（`TagKind.Ending` vs 题材标签，共享函数 `splitClassificationTags`）分离，不按名称硬编码或写死 ID；仅当结局标签建齐至少 `MIN_COMPLETE_ENDING_TAGS`（2 个）时，已完结末章才展示结局区，否则允许仅提交题材标签。
- **幂等与防重**：
  - 服务端按 `ReaderClassificationSubmission.request_id` 唯一索引保证网络重试幂等，同 `requestId` 提交不同载荷返回 `409 REQUEST_ID_CONFLICT`；历史提交的场景快照不随作品后续完结改变；
  - 前端仅在服务端确认成功后按 `${workId}:${chapterId}:${scene}` 记录本地已提交状态，刷新或回看同一入口不再重复邀请；首章提交不影响末章，连载增章或转完结后可在新场景继续参与。
- **接口与限流**：
  - 公开提交：`POST /public/reader-classifications`（请求体上限 `4 KiB`）；由契约 `rateLimit` 元数据声明默认限流（单 IP 每 10 分钟最多 5 次，支持管理端动态调参），由统一 `AppRateLimitGuard` 拦截返回 `429 TOO_MANY_REQUESTS`（附 `Retry-After` 与 `retryAfterSeconds`）。
  - 后台汇总：`GET /admin/works/{id}/reader-classifications`（需管理端 JWT 鉴权，响应头固定 `Cache-Control: private, no-store`），展示各场景有效提交数、完结末章结局统计与题材分场景统计。

## 意见反馈

- **公开匿名提交**：主站 `/contact` 调用 `POST /public/feedbacks`（`204 No Content`，无需登录），提交 `content`（5–1000 Unicode 字符）与可选 `contact`（≤ 50 字符，空串归一化为省略）；严格对象 Schema 拒绝额外字段与 `\0` 空字节，流式请求体上限 `16 KiB`（超限 `413`、非 JSON/UTF-8 `415`）。
- **隐私与日志边界**：意见正文与联系方式仅通过管理端鉴权接口 `GET /admin/feedbacks` 按 ID 倒序分页返回，禁止进入常规请求日志。
- **接口限流与代理信任**：`POST /public/feedbacks` 由契约 `rateLimit` 元数据声明默认限流（单 IP 每 10 分钟最多 3 次，支持管理端动态调参），由统一 `AppRateLimitGuard` 拦截返回 `429 TOO_MANY_REQUESTS`（附 `Retry-After` 与 `retryAfterSeconds`）；反向代理部署时须正确配置 `API_TRUST_PROXY`（禁止纯数字跳数，使用 `loopback`、可信代理 IP 或 CIDR）确保提取真实客户端 IP。
