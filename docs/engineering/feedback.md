# 意见反馈

公开页面 `/contact` 通过 `POST /api/web/feedback` 提交意见和可选联系方式，不要求登录。反馈保存到 PostgreSQL 的 `Feedback` 表。登录后台后可在 `/admin/feedback` 按 ID 倒序分页查看。联系方式和意见正文只在管理接口返回，不进入常规请求日志。

提交接口只接受 UTF-8 的 `application/json`，其中 `content` 和选填的 `contact` 都必须是字符串。接口拒绝附件、额外字段和压缩请求。请求体上限为 16 KiB，按实际读取的字节数检查。HTTP 状态与响应体的业务码分别定义：

| HTTP 状态 | 业务码  | 原因               |
| --------- | ------- | ------------------ |
| `400`     | `40002` | JSON 或字段不合法  |
| `413`     | `40014` | 请求体超过上限     |
| `415`     | `40015` | 类型或编码不受支持 |

上线时应用 `20261126080000_add_feedback` 数据库迁移，该迁移只新增 `Feedback` 表。

## 接口限流

`POST /api/web/feedback` 由 Nuxt 模块 `nuxt-api-shield` 在 Nitro 中间件层按客户端 IP 限流（配置见 `nuxt.config.ts`），限流计数独立保存在 Nitro `unstorage` 的 `shield` 命名空间（当前使用内存驱动 `memory`），不进入 PostgreSQL：

- 默认规则：同一 IP 每 600 秒（10 分钟）最多请求 3 次，超限后临时封禁 600 秒。
- 超限响应：返回 HTTP `429` 和 `Retry-After` 响应头，并附带 `delayOnBan` 延迟；前端页面提示剩余等待时间并保留表单内容。
- 过期清理：Nitro 定时任务自动运行模块内置的 `shield:cleanBans`（每 15 分钟）和 `shield:cleanIpData`（每日一次）。
- 扩展多实例时，可将 `nuxt.config.ts` 中 `nitro.storage.shield` 的驱动切换为 `redis`，业务代码无需修改。

部署在反向代理（如 Nginx、Caddy）后时，需要确保反代层覆盖而非透传客户端伪造的 `X-Forwarded-For`，并配置以下运行时环境变量：

| 服务端环境变量                                        | 默认值  | 用途                                       |
| ----------------------------------------------------- | ------- | ------------------------------------------ |
| `NUXT_NUXT_API_SHIELD_SECURITY_TRUST_X_FORWARDED_FOR` | `false` | 是否从 `X-Forwarded-For` 解析真实客户端 IP |
| `NUXT_NUXT_API_SHIELD_SECURITY_TRUSTED_PROXY_HOPS`    | `1`     | 应用前方的可信反向代理层数                 |

## 数据库集成测试

PR 检查使用独立的 PostgreSQL 17 数据库运行反馈集成测试。本地运行时，`pnpm run db:up` 在首次初始化数据卷时自动创建 `moelian_feedback_test`。已有数据卷可通过下面的命令补建隔离库，保留现有数据。测试只允许连接本机同名测试库，并会清空其中的反馈数据。

```sh
docker compose exec -T postgres psql -U moelian -d postgres < docker/postgres/init-test-db.sql
export FEEDBACK_TEST_DATABASE_URL="postgresql://moelian:moelian@127.0.0.1:${MOELIAN_DB_PORT:-55432}/moelian_feedback_test"
DATABASE_URL="$FEEDBACK_TEST_DATABASE_URL" pnpm exec prisma migrate deploy
pnpm exec vitest run tests/integration/feedback.spec.ts
```
