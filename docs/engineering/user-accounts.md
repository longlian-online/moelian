# 用户账号

主站提供用户注册、登录、退出、找回密码与修改密码功能，与后台管理员账号相互隔离。

## 边界

- 用户数据存放在 `User`、`UserSession` 和 `UserEmailVerification` 表，与 `Admin`、`AdminRefreshSession` 隔离。
- 新密码使用 `bcrypt` 哈希存储。旧读者账号首次使用原密码成功登录后，会将旧摘要升级为 `bcrypt`。注册验证码使用服务端密钥计算 HMAC-SHA256 摘要，会话仅在数据库保存随机令牌的 SHA-256 哈希。
- 注册只创建用户。登录后返回 `{ expiresIn, user }`，其中 `expiresIn` 的单位是秒。访问令牌保存在 API 主机的 `moelian_user_access` Cookie 中，使用 `HttpOnly`、`SameSite=Lax` 和 `Path=/user`。它是 15 分钟有效的 JWT，使用用户专用派生密钥、类型和受众，独立于管理员登录。
- 刷新令牌保存在 API 主机的 `moelian_user_refresh` Cookie 中，使用 `HttpOnly`、`SameSite=Lax` 和 `Path=/user/auth`，生产环境强制 `Secure`。登录、续签、读取资料和退出需要允许凭据，浏览器的 Origin 必须在 API 的 `CORS_ALLOWED_ORIGINS` 中。主站和 API 应同站部署，本地统一用 `localhost`。
- `UserSession.token_hash` 保存刷新令牌摘要。每次续签在一条 SQL 中校验账号状态、会话有效期和旧摘要，换用新的随机令牌并将会话有效期延长到 7 天后。并发请求只有一个能成功，失败响应不覆盖新的 Cookie。退出会撤销会话并清理 Cookie。
- `/user/me` 验签后用一次只读查询确认会话和账号仍然有效，确保退出、禁用立即影响服务端请求。已渲染的用户名可能保留到下次校验。普通查询不修改会话。
- 公开作品与阅读接口仍使用 `credentials: omit`，不随登录态变化，不影响 SSR 与公开缓存。
- 验证码统一存储在 PostgreSQL `UserEmailVerification` 表，注册在单次数据库事务内通过 `SELECT ... FOR UPDATE` 原子核销并创建账号；过期会话与过期验证码由每日定时任务 `CleanupScheduler` 清理。

## 浏览器如何恢复登录

主站启动时移除旧的 `moelian_user_token`，只在内存保存用户资料与下次检查时间。浏览器自动携带两个 HttpOnly Cookie。首次打开和临期时通过 `/user/auth/session` 读取用户及访问令牌剩余秒数，剩余 30 秒内自动续签。登录与退出通过 BroadcastChannel 提醒其他页面重查，不传递令牌。

两个 Cookie 都不存在时，恢复接口直接返回空值，游客不调用续签。临期或恢复接口返回 401 时，主站调用一次 `/user/auth/refresh`，直接使用响应中的用户资料。同一页共享正在执行的请求，支持 Web Locks 的浏览器还会在标签页间串行处理登录、续签与退出。续签被判定无效才清理登录态，网络错误可重试。升级自单令牌版本时需重新登录一次，沿用现有会话表，无需另做数据库迁移。

旧数据库通过新增迁移将 `Reader`、`ReaderSession`、`ReaderEmailVerification` 原地改名，保留现有记录和账号 ID。切换后请重新登录，未使用的旧验证码需重新获取。

## 接口

| 方法 | 路径                         | 请求 / 返回                                                  |
| ---- | ---------------------------- | ------------------------------------------------------------ |
| POST | `/user/auth/register/check`  | 用户名或邮箱 / 各字段是否已注册                              |
| POST | `/user/auth/code`            | 邮箱及用途 / 202、请求 ID、PENDING 与重发等待秒数            |
| POST | `/user/auth/code/status`     | 请求 ID / PENDING、SENT（含投递方式）、PROCESSED 或 FAILED   |
| POST | `/user/auth/register`        | 用户名、邮箱、密码、验证码 / 用户 ID 与用户名                |
| POST | `/user/auth/password/reset`  | 邮箱、找回码、newPassword / 204                              |
| POST | `/user/auth/password/change` | 访问 Cookie、currentPassword、newPassword / 204              |
| POST | `/user/auth/login`           | 用户名或邮箱、密码 / `{ expiresIn, user }` 并设置两个 Cookie |
| POST | `/user/auth/refresh`         | 刷新 Cookie / `{ expiresIn, user }` 并轮换两个 Cookie        |
| GET  | `/user/auth/session`         | 检查登录 Cookie，游客返回 null，已登录返回用户和剩余秒数     |
| GET  | `/user/me`                   | 访问 Cookie / `{ expiresIn, user }`                          |
| POST | `/user/auth/logout`          | 刷新 Cookie / 204，撤销当前会话并清除两个 Cookie             |

## 找回和修改密码

- 未登录时从登录弹窗「忘记密码？」切换进入找回密码视图。找回码只发给已启用的账号。未注册和已禁用的邮箱保留冷却占位，内部状态为 SKIPPED，不会收到邮件，也不能使用该记录重置密码。前端对已处理的请求统一显示条件提示。投递失败可重新获取。
- 登录后从用户名菜单进入「修改密码」弹窗。服务端要求可信 Origin、活动会话和正确的原密码。新密码遵循注册规则，主动改密时必须与原密码不同。
- 两条路径都在同一事务内更新密码、删除未使用的找回码并撤销该用户所有会话。主动修改时同时清除当前浏览器的两个登录 Cookie。重置接口无需登录，也不自动签发新会话。
- `UserEmailVerification` 按邮箱和用途联合定位。默认用途为 `REGISTER`，找回使用 `RESET_PASSWORD`。两者分别计算摘要、冷却与错误次数。升级时旧记录保留为注册用途。仅 SENT 可核销，验证码有效期 10 分钟，最多尝试 5 次。

## 代码结构

- 契约与校验：`packages/contracts/src/user/`
- 用户模块：`apps/api/src/modules/users/`（负责新建用户、凭证校验与密码更新）
  - `users.controller.ts` 提供查重、验证码申请、发送状态查询和注册接口。
  - `users.service.ts` 负责查重、注册建号与登录凭证校验，验证码申请和核销委托给验证码模块。
  - `user-passwords.service.ts` 负责准备密码更新、验证重置码或原密码并更新密码。会话模块统一编排事务和全设备撤销
  - `users.repository.ts`：封装 `User` 的 Prisma 与原生 SQL 读写
  - `users.mapper.ts`：负责用户资料、注册冲突的纯映射
- 验证码模块 `apps/api/src/modules/verification/` 独立负责发码、投递、状态查询、核销和过期清理。仅此模块写入 `UserEmailVerification`。
  - `verification-mail-template.helper.ts`：生成注册及找回密码邮件的 HTML 正文
- 会话模块：`apps/api/src/modules/sessions/`（负责会话增删改查）
  - `sessions.controller.ts` 提供登录、会话恢复、续签、身份查询、退出和两种改密接口，统一管理双 Cookie。
  - `user-sessions.service.ts` 编排会话操作和改密事务，确保密码更新与全设备会话撤销一起提交或回滚。
  - `user-token.service.ts`：签发并校验用户 JWT，生成刷新令牌与摘要
  - `sessions.repository.ts` / `sessions.mapper.ts`：封装 `UserSession` 读写与响应映射
- 邮件发送：`apps/api/src/infra/mail/`
- 主站前端：`apps/main/app/components/account/`、`apps/main/app/composables/useUserAccountDialog.ts`、`apps/main/app/composables/useUserAuth.ts`，续签与并发协调由 `useSessionRefresh.ts` 管理

全局弹窗 `UserAccountDialog` 统一使用 `view` 切换登录、注册、找回密码和修改密码四个视图，登录与改密均在当前浏览上下文中完成。`useUserAuth.ts` 提供账号操作，`useSessionRefresh.ts` 负责首次恢复、临期续签、请求合并及跨标签页锁内重查。

## 验证码异步投递

验证码记录提交后启动进程内发送任务，每个进程最多同时发送 10 封。仅用请求 ID 更新仍处于 PENDING 的记录，旧任务不能覆盖新请求。SMTP 接受或本地文件写入完成后才标记 SENT 并允许核销。FAILED 允许立即重新申请，仍受 IP 限流保护。

页面查询间隔从 1.5 秒递增至 5 秒，页面不可见时暂停查询。任务不跨重启恢复，60 秒后未完成可以重新获取。

## 本地运行与 SMTP

执行 `pnpm dev --main --env local` 启动后打开 `http://localhost:3000`（或当前配置的 `MAIN_PORT`），点击导航栏「登录」打开账号弹窗。

- `local` 模式默认 `MAIL_DRIVER=file`，点击「获取验证码」后可在 `.local/mail/` 最新 JSON 文件中查看 6 位验证码。
- 生产环境禁止使用 `file`，需配置 `MAIL_DRIVER=smtp` 以及 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD`、`MAIL_FROM`（465 端口使用隐式 TLS，其他端口要求 STARTTLS）。
