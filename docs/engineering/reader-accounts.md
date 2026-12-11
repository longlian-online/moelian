# 读者账号

主站提供独立的读者注册、登录与退出能力，与后台管理员账号相互隔离。

## 边界

- 读者数据存放在 `User`、`UserSession` 和 `UserEmailVerification` 表，与 `Admin`、`AdminRefreshSession` 隔离。
- 密码使用 `bcrypt` 哈希存储，注册验证码使用服务端密钥计算 HMAC-SHA256 摘要，会话仅在数据库保存随机令牌的 SHA-256 哈希。
- 登录与注册接口在响应体返回 `{ token, reader }`，主站仅在浏览器端将令牌写入 `localStorage`，并通过 `Authorization: Bearer <token>` 携带访问 `/reader/me` 与 `/reader/auth/logout`。
- 公开作品与阅读接口仍使用 `credentials: omit`，不随登录态变化，不影响 SSR 与公开缓存。
- 验证码统一存储在 PostgreSQL `UserEmailVerification` 表，注册在单次数据库事务内通过 `SELECT ... FOR UPDATE` 原子核销并创建账号与会话；过期会话与过期验证码由每日定时任务 `CleanupScheduler` 清理。

## 接口

| 方法 | 路径                          | 请求 / 返回                                         |
| ---- | ----------------------------- | --------------------------------------------------- |
| POST | `/reader/auth/register/check` | 用户名或邮箱 / 各字段是否已注册                     |
| POST | `/reader/auth/code`           | 邮箱 / 投递方式与重发等待秒数                       |
| POST | `/reader/auth/register`       | 用户名、邮箱、密码、验证码 / `{ token, reader }`    |
| POST | `/reader/auth/login`          | 用户名或邮箱、密码 / `{ token, reader }`            |
| GET  | `/reader/me`                  | `Authorization: Bearer <token>` / 用户 ID 与用户名  |
| POST | `/reader/auth/logout`         | `Authorization: Bearer <token>` / 204，撤销当前会话 |

## 代码结构

- 契约与校验：`packages/contracts/src/reader/`
- 后端模块：`apps/api/src/modules/readers/`
  - `readers.controller.ts`：统一承载全部 6 个读者接口
  - `readers.service.ts`：注册、登录、查重、`me`、登出
  - `reader-codes.service.ts`：验证码冷却预留、发信、事务内核销与过期清理
  - `reader-sessions.service.ts`：令牌生成、有效会话查询、撤销与过期清理
- 邮件发送：`apps/api/src/infra/mail/`
- 主站前端：`apps/main/app/pages/account.vue`、`apps/main/app/components/account/`、`apps/main/app/composables/useReaderAuth.ts`

## 本地运行与 SMTP

执行 `pnpm dev --main --admin --env local` 启动后打开 `http://localhost:3000/account`。

- `local` 模式默认 `MAIL_DRIVER=file`，点击「获取验证码」后可在 `.local/mail/` 最新 JSON 文件中查看 6 位验证码。
- 生产环境禁止使用 `file`，需配置 `MAIL_DRIVER=smtp` 以及 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD`、`MAIL_FROM`（465 端口使用隐式 TLS，其他端口要求 STARTTLS）。
