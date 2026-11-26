# 意见反馈

公开页面 `/contact` 通过 `POST /api/web/feedback` 提交意见和可选联系方式，不要求登录。反馈保存到 PostgreSQL。登录后台后可在 `/admin/feedback` 按提交时间倒序分页查看。联系方式和意见正文只在管理接口返回，不进入常规请求日志。

提交接口只接受 UTF-8 的 `application/json`，其中 `content` 和选填的 `contact` 都必须是字符串。接口拒绝附件、额外字段和压缩请求。请求体上限为 16 KiB，按实际读取的字节数检查。这些请求不占用反馈限流额度。HTTP 状态与响应体的业务码分别定义：

| HTTP 状态 | 业务码  | 原因                   |
| --------- | ------- | ---------------------- |
| `400`     | `40002` | JSON 或字段不合法      |
| `413`     | `40014` | 请求体超过上限         |
| `415`     | `40015` | 类型或编码不受支持     |
| `429`     | `40013` | 当前窗口内提交已达上限 |

上线时应用 `20261126080000_add_feedback` 数据库迁移。迁移新增反馈表和限流表。

| 服务端环境变量                            | 默认值 | 用途                                             |
| ----------------------------------------- | ------ | ------------------------------------------------ |
| `NUXT_FEEDBACK_RATE_LIMIT_WINDOW_SECONDS` | `600`  | 固定窗口的秒数，从首个占用额度的请求开始         |
| `NUXT_FEEDBACK_RATE_LIMIT_MAX_REQUESTS`   | `3`    | 同一来源 IP 在当前窗口内可提交的次数             |
| `NUXT_RATE_LIMIT_TRUSTED_PROXIES`         | 空     | 可信反向代理的 IP，用逗号分隔，支持 IPv4 和 IPv6 |

未配置次数或窗口，或配置值不是有效正整数时，使用默认值。字段校验失败不占用额度。通过校验后，先原子占用额度，再写入反馈。带请求 ID 的提交保存失败时会回滚额度。超过额度时返回 HTTP `429` 和 `Retry-After`（剩余秒数）。页面提示提交过于频繁和需要等待的时间，并保留已填写的内容。同一部署的所有实例用同一个数据库及业务范围计数。Nitro 每小时清理过期计数，过期窗口在下一次提交时也会重新计数。

后台「接口限流」可以查看、修改及恢复已登记接口的默认规则。规则优先级是后台保存的设置、部署环境变量、代码默认值。保存后下一次有效提交会读取新规则，现有计数保留。最大次数立即适用于已有窗口，窗口时长从下一次创建窗口时生效。

新增限流接口时，在 `server/service/rate-limit.ts` 登记唯一的 `scope`、接口名称、方法、路径和默认额度，然后在 `defineRateLimitedHandler` 中引用该 `scope`。规则会自动出现在管理页，无需新增配置 API。各接口按 `scope` 分开计数。包装器校验通过后统一识别来源、占用额度和处理超限响应。PostgreSQL 在事务内锁住同一计数行，保证并发请求按额度放行。

部署后台限流配置前需应用 `20261126154000_add_rate_limit_overrides` 迁移。

反馈页在 `Idempotency-Key` 请求头中发送 UUID。同一份表单重试时沿用原 ID，修改内容后重新生成。校验通过后，路由调用通用的 `runIdempotentWrite`，按接口范围和请求 ID 在 PostgreSQL 事务中加锁。相同 ID 和相同输入复用成功结果，相同 ID 携带不同内容返回 HTTP `409`（业务码 `40016`）。首次请求在同一事务中占用额度、保存反馈并登记成功。事务失败时回滚，允许用原 ID 重试。接入该封装的写入接口返回空结果，且必须使用封装传入的事务连接。旧客户端不发送请求 ID 时维持原提交流程，不提供去重。

部署时应用 `20261126153000_add_idempotent_writes` 迁移。

默认以直连 IP 为准。经过反向代理时，把可信代理的实际连接 IP 配置到 `NUXT_RATE_LIMIT_TRUSTED_PROXIES`，并确保可信代理覆盖或按顺序追加实际对端地址到 `X-Forwarded-For`。应用从最靠近它的一侧跳过可信代理后读取第一个非代理地址。只配置受控代理地址，不能把客户端网段或来源地址当作可信代理。缺少可靠来源时使用共同的限流额度。

PR 检查使用独立的 PostgreSQL 17 数据库运行反馈集成测试。本地运行时，`pnpm run db:up` 在首次初始化数据卷时自动创建 `moelian_feedback_test`。已有数据卷可通过下面的命令补建隔离库，保留现有数据。测试只允许连接本机同名测试库，并会清空其中的反馈和限流数据。

```sh
docker compose exec -T postgres psql -U moelian -d postgres < docker/postgres/init-test-db.sql
export FEEDBACK_TEST_DATABASE_URL="postgresql://moelian:moelian@127.0.0.1:${MOELIAN_DB_PORT:-5432}/moelian_feedback_test"
DATABASE_URL="$FEEDBACK_TEST_DATABASE_URL" pnpm exec prisma migrate deploy
pnpm exec vitest run tests/integration/feedback.spec.ts
```
