# 用户账号

主站提供独立的用户注册、登录与退出能力，与后台管理员账号相互隔离。

## 边界

- 用户数据存放在 `User`、`UserSession` 和 `UserEmailVerification` 表，与 `Admin`、`AdminRefreshSession` 隔离。
- 密码使用 `bcrypt` 哈希存储，注册验证码使用服务端密钥计算 HMAC-SHA256 摘要，会话仅在数据库保存随机令牌的 SHA-256 哈希。
- 登录与注册接口在响应体返回 `{ token, user }`，主站仅在浏览器端将令牌写入 `localStorage`，并通过 `Authorization: Bearer <token>` 携带访问 `/user/me` 与 `/user/auth/logout`。
- 会话有效期 7 天，采用隐式滑动续期：当有效会话剩余有效期不足一半（3.5 天）时，访问 `/user/me` 会自动将数据库中的 `expires_at` 延长至当前时间起 7 天，前端无需更换令牌。
- 公开作品与阅读接口仍使用 `credentials: omit`，不随登录态变化，不影响 SSR 与公开缓存。
- 验证码统一存储在 PostgreSQL `UserEmailVerification` 表，注册在单次数据库事务内通过 `SELECT ... FOR UPDATE` 原子核销并创建账号与会话；过期会话与过期验证码由每日定时任务 `CleanupScheduler` 清理。

## 接口

| 方法 | 路径                        | 请求 / 返回                                         |
| ---- | --------------------------- | --------------------------------------------------- |
| POST | `/user/auth/register/check` | 用户名或邮箱 / 各字段是否已注册                     |
| POST | `/user/auth/code`           | 邮箱 / 投递方式与重发等待秒数                       |
| POST | `/user/auth/register`       | 用户名、邮箱、密码、验证码 / `{ token, user }`      |
| POST | `/user/auth/login`          | 用户名或邮箱、密码 / `{ token, user }`              |
| GET  | `/user/me`                  | `Authorization: Bearer <token>` / 用户 ID 与用户名  |
| POST | `/user/auth/logout`         | `Authorization: Bearer <token>` / 204，撤销当前会话 |

## 代码结构

- 契约与校验：`packages/contracts/src/user/`
- 后端模块：`apps/api/src/modules/users/`
  - `users.controller.ts`：统一承载全部 6 个用户接口
  - `users.service.ts`：组合 `UsersRepository`、`UsersMapper` 与 `MailService`，处理注册、登录、查重、发码核销、Bearer 会话与隐式续期、登出及过期清理（零 SQL）
  - `users.repository.ts`：封装全部 `User`、`UserSession`、`UserEmailVerification` 的 Prisma 与原生 SQL 读写
  - `users.mapper.ts`：负责用户资料、鉴权响应、注册冲突与验证码邮件的纯映射
- 邮件发送：`apps/api/src/infra/mail/`
- 主站前端：`apps/main/app/pages/account.vue`、`apps/main/app/components/account/`、`apps/main/app/composables/useUserAuth.ts`

## 本地运行与 SMTP

执行 `pnpm dev --main --env local` 启动后打开 `http://localhost:3000/account`。

- `local` 模式默认 `MAIL_DRIVER=file`，点击「获取验证码」后可在 `.local/mail/` 最新 JSON 文件中查看 6 位验证码。
- 生产环境禁止使用 `file`，需配置 `MAIL_DRIVER=smtp` 以及 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD`、`MAIL_FROM`（465 端口使用隐式 TLS，其他端口要求 STARTTLS）。
