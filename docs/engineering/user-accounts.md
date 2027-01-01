# 读者账号与会话体系规范

本文档定义 Moelian 读者账号系统的跨端架构不变量、单 Cookie 会话模型、账号软删除约束、邮箱验证码与 SMTP 邮件驱动、按路由隔离的 CORS 策略及主站客户端接入规范。

## 一、核心架构不变量（`/public/*` 与 `/user/*` 严格隔离）

- **`/public/*` 始终无状态可缓存**：公开阅读接口不读取登录态、不依赖 Cookie、不夹带读者私有字段；主站客户端经 `usePublicApi()` 发起请求，固定 `credentials: 'omit'`。
- **`/user/*` 收拢全部读者契约**：读者认证、个人资料与后续所有读者私有业务（收藏、书架、阅读历史等）统一位于 `/user/*` 前缀，由 `@moelian/contracts/user` 建模。
- **Cookie 路径物理隔离**：读者会话 Cookie 固定 `Path=/user`，浏览器访问 `/public/*` 与静态资源时不发送会话 Cookie，保证公开链路零认证开销与边缘缓存命中。

## 二、单 Cookie 会话模型与生命周期

读者端采用标准不透明会话 Cookie + PostgreSQL 持久化方案，**不签发用户侧 JWT，不提供 `/user/auth/refresh` 端点**。

| 参数 / 机制        | 当前配置与语义                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| **Cookie 名称**    | `moelian_user_session`（`HttpOnly`、`SameSite=Lax`、`Path=/user`、`Secure` 由 `AUTH_COOKIE_SECURE` 控制，生产强制 `true`） |
| **服务端存储**     | `UserSession` 表仅存高熵随机凭证（48 字节 Base64URL）的 `SHA-256` 哈希、过期时间、绝对上限、撤销时间与客户端元信息         |
| **单次有效期**     | `7` 天；请求命中剩余有效期 `< 3.5` 天时在服务端滑动延期 `7` 天并回写 `Set-Cookie`（不超过绝对上限）                        |
| **绝对寿命上限**   | 自创建起 `30` 天（`max_expires_at`），到期强制重新登录                                                                     |
| **并发设备上限**   | 单账号最多保留 `20` 个活跃会话，超出时自动撤销最旧活跃会话                                                                 |
| **鉴权守卫与解耦** | `UserAuthGuard` 响应 `@UserAuth()` / `@OptionalUserAuth()`，通过 `UserSessionVerifierRegistry` 调用 `UserSessionsService`  |
| **游客与失效语义** | `GET /user/auth/session` 对游客返回 `200 null`；携带已过期、已撤销或禁用账号 Cookie 时自动清 Cookie 并返回 `200 null`      |
| **全端即时撤销**   | 修改密码、找回密码与注销账号均在同一数据库事务内批量撤销该用户全部活跃会话，并清除当前响应 Cookie                          |
| **历史会话清理**   | `CleanupScheduler` 每日北京时间 `05:10` 运行 `cleanup.expired_user_sessions`，清理过期或已撤销超 `7` 天的历史会话记录      |

## 三、账号模型、软删除与安全边界

- **最小字段集（`User` 表）**：包含 `nickname`（注册时由邮箱本地部分截断至 ≤ 24 字符安全派生，不暴露完整邮箱，后续可独立修改）、`email`、`password_hash`、`avatar_id`（可选关联 `Resource`）、`email_verified_at`、`status`（`Active` / `Disabled`）与 `deleted_at`；不含 `username` 字段。
- **部分唯一索引与注销重注册**：`email` 通过 PostgreSQL 部分唯一索引（`WHERE deleted_at IS NULL`）约束活跃账号唯一性。注销账号须先校验当前密码，随后在同一事务内写入 `deleted_at` 并撤销全部会话，原邮箱即可重新注册。
- **登录保护与防枚举**：登录使用邮箱与密码，受账号维度失败退避保护（15 分钟内连续失败 10 次返回 `429 TOO_MANY_REQUESTS`）；登录密码比对采用恒定时间校验，找回密码对不存在或已禁用邮箱静默返回成功且不发信，避免账号枚举。

## 四、邮箱验证码、Redis 风控与邮件驱动

### 1. Redis 统一承载与多级频控

验证码、风控计数与全站限流统一复用 `REDIS_CLIENT`（非生产环境未配置 `REDIS_URL` 时自动回退进程内内存实现）：

- **验证码生命周期**：6 位数字验证码以哈希形式存入 Redis，TTL `10` 分钟，最多 `5` 次尝试，校验与消费由原子 Lua 脚本一次完成，防止并发重放。
- **三级发信限频**：单邮箱 `60` 秒重发冷却、单邮箱 `24` 小时上限 `8` 次、全站每小时上限 `200` 次、全站每日上限 `400` 次（按 `Asia/Shanghai` 自然日 `00:00` 自动清零，对齐腾讯云 SES 每日 500 封自然日额度；触达上限后对全部请求——含未注册邮箱找回密码——统一拦截返回 `429 USER_MAIL_DAILY_LIMIT`「今日邮件已达到限额，请明天再试吧～」，不再调用外部邮件服务且防止枚举）；叠加契约声明的 `AppRateLimitGuard`（`RedisRateLimitStorage`）动态 IP 限流。
- **异步发码**：`POST /user/auth/code` 完成账号检查、IP 限流、可用性检查与一阶段原子冷却/配额扣减后即返回 `200` 与 `resendAfterSeconds`，主站立即开始 60 秒倒计时。Redis 冷却、验证码与三级配额键共享 `{user:v}` Hash Tag，保证单机与 Redis Cluster 下多键 Lua 均同槽执行。未注册或已禁用邮箱找回密码时仍走同口径配额与可用性检查，但仅写冷却不扣发信配额、不发邮件。邮件驱动禁用或停机时直接报错；单实例在途投递达到 15 封缓冲上限时返回 `429 TOO_MANY_REQUESTS`（5 秒后重试），不再触发 5xx 系统告警。
- **激活与重发**：邮件经 `nodemailer` 连接池投递（最多 3 条并发连接、10 秒 `AbortSignal` 总超时中止，保留空闲断连自愈）。SMTP 接受邮件后才按槽位所有权激活新码，日额度归入申请当天；投递失败或超时时按所有权原子回滚本次冷却与配额，保留之前仍有效的验证码，IP 限流计数照常累计。读者在倒计时结束后可重发，无需轮询。改密、注销或成功消费验证码后会退役当前槽位所有权，阻止在途旧请求激活。
- **停机与可观测性**：停机时在 `onModuleDestroy` 最长等待 15 秒排空在途任务，再在 `beforeApplicationShutdown` 强制关闭剩余 SMTP 连接；进程异常硬杀可能丢失在途投递（最多涉及当前在途任务，服务端不自动重发）。后台投递输出独立 OTel Span（`verification.mail.deliver`）与指标（`moelian.verification.mail.deliveries`、`moelian.verification.mail.duration`）。

### 2. 邮件驱动与 SMTP 配置（`apps/api/src/infra/mail/`）

| `MAIL_DRIVER` | 适用环境     | 行为说明                                                                                                                               |
| ------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `disabled`    | 默认 / 止损  | 显式关闭邮件投递，拒绝受理发码请求                                                                                                     |
| `file`        | 仅非生产环境 | 落盘 JSON 邮件至 `.local/mail/`（可通过 `MAIL_FILE_DIR` 覆写），开发态同时在终端输出单行收件与验证码摘要，`pnpm dev` mock 模式默认开启 |
| `smtp`        | 生产 / SIT   | 基于 `nodemailer` 连接池投递标准 SMTP 邮件（`pool: true`、`maxConnections: 3`、`maxMessages: 50`、10s 超时）                           |

SMTP 驱动配置与安全约束：

- 必填变量：`MAIL_DRIVER=smtp`、`SMTP_HOST`、`SMTP_USER`、`SMTP_PASSWORD`、`MAIL_FROM`；可选 `SMTP_PORT`（默认 `465`）与 `SMTP_SECURE`（`auto` | `true` | `false`，默认 `auto`：`465` 启用隐式 TLS，生产环境或 `587` 端口对非隐式 TLS 连接强制 `STARTTLS`）。
- 接入第三方托管邮箱服务时，按服务商规范配置专用密码或 API 凭证，并保持 `MAIL_FROM` 发件地址与认证账号匹配。
- 按 `verification.mail.sent` 的 `duration_ms` 与 OTel 指标观察受理到激活的耗时。`verification.mail.failed` 的 `stage` 区分投递失败（`send`）和激活失败（`activate`），`verification.mail.expired` 表示请求已过期或撤销；激活失败不回滚已发邮件配额。SMTP 异常仅保留白名单错误码，Redis 阶段仅记 `error_name` / `error_code`，不记录密码、邮箱、原始响应或验证码明文。若遇上游故障，可切换 `MAIL_DRIVER=disabled` 止损。

## 五、按路由前缀隔离的 CORS 与 Origin 校验

`MAIN_ALLOWED_ORIGINS` 与 `ADMIN_ALLOWED_ORIGINS` 按路由前缀严格隔离，防止主站与管理后台凭证域互相串通：

| 路由前缀              | 允许凭据来源            | Origin / CSRF 校验                                                    |
| --------------------- | ----------------------- | --------------------------------------------------------------------- |
| `/user/*`             | `MAIN_ALLOWED_ORIGINS`  | `@UserAuth()` 写操作强制校验可信 `Origin`；公开写操作对浏览器请求校验 |
| `/auth/*`、`/admin/*` | `ADMIN_ALLOWED_ORIGINS` | 管理端刷新 Cookie 与登录/退出接口按管理端白名单校验 `Origin`          |
| `/public/*`           | 不开放 `credentials`    | 公开只读跨域放行，无状态可缓存                                        |

过渡期当未显式配置新变量但存在旧 `CORS_ALLOWED_ORIGINS` 时自动回退并输出一次性启动警告；部署配置拆分完成后应显式配置两个独立变量。

## 六、主站客户端接入与开发代理（`apps/main`）

- **前后端边界**：`useUserApi()` 仅限浏览器端调用（SSR 阶段调用会立即抛错），访问 `/user/*` 时由客户端按契约自动携带 `credentials: 'include'`；`apps/main/server/` 严禁导入 `@moelian/contracts/user`（由 `lint/boundaries.mts` 强制拦截）。
- **会话与交互承载**：读者登录态由 Pinia Store `stores/user-auth.ts`（`useUserAuthStore`）统一管理（含单飞请求合并、代次防竞态与 `401` 本地清理），`plugins/user-auth.client.ts` 在水合完成后调用 `refresh()` 恢复会话并经 `lib/account/auth-channel.ts`（`BroadcastChannel`）跨标签页同步；全局弹窗状态由 `stores/user-account-dialog.ts` 驱动，默认布局通过 `<LazyUserAccountDialog>` 按需加载，不新增 `/login` 或 `/account` 页面路由。
- **远端联调代理**：执行 `pnpm dev --main -e <env>` 连远端 API 时，`apps/main/nuxt.config.ts` 的 Nitro `devProxy['/api']` 自动重写 Cookie Domain 与 `Path`（`/user` → `/api/user`），并在环境文件配置了远端 `NUXT_PUBLIC_SITE_URL` 时通过 `MAIN_DEV_API_PROXY_ORIGIN` 改写转发 `Origin`，免改远端白名单即可完整体验登录与写操作。

## 七、读者头像上传、重编码与资源回收

- **前端裁剪与预览**：执行数据库迁移 `20261218020000_user_avatar` 后，读者可从桌面用户菜单或移动端抽屉打开全局弹窗的「更换头像」视图。原图限 JPG、PNG、WebP，小于 2 MB，宽高至少 128 像素、总像素不超过 2500 万。浏览器本地固定圆形取景，裁剪为 512 × 512 后统一导出无损 PNG 直传临时对象（消除前后端两段有损压缩）。已设置自定义头像时点击可查看完整方形大图，未设置头像或加载失败时显示默认主题小橘子图标（`useSiteTheme().themeConfig.orangeLogo`，默认素材见 `apps/main/app/assets/themes/default/orange.webp`）。
- **直传与绑定接口**：`POST /user/avatar/upload` 与 `POST /user/avatar/update` 均受 `@UserAuth()` 单 Cookie 会话与主站可信 `Origin` 保护。客户端按裁剪结果提交字节数 `size` 和扩展名 `ext`（当前主站固定 `png`，接口契约同时保留 `webp` 以兼容灰度期老客户端），获取预签名 PUT 地址并匿名直传。随后提交 `resourceId` 绑定头像，成功后即时更新 `useUserAuthStore` 并经 `BroadcastChannel` 同步其他标签页。
- **服务端校验与重编码**：`AvatarUploadService` 基于 `Resource.creator_id` 校验资源归属，核验对象存在与精确字节数后经预签名读地址拉取原对象，使用 `sharp` 校验图片为与扩展名一致的静态正方形 WebP 或 PNG（边长 128–512 像素），按 `@moelian/contracts/common` 真源 `IMAGE_COMPRESSION_PROFILES.userAvatar`（`512 × 512`、WebP 质量 `86`）执行唯一有损编码并写入独立正式对象（部署 API 时须携带目标平台 `sharp` 原生依赖，且 API 需能访问存储的预签名读取地址）。
- **状态流转与延迟回收**：临时上传资源为 `Pending`，重编码正式对象以 `Deprecated` 预登记并在事务内激活为 `Active`，同时消费原 `Pending` 并将旧头像置为 `Deprecated`；注销账号同样在事务内解除 `User.avatar_id` 并将旧头像置为 `Deprecated`。超过 30 分钟的 `Pending` 与 `Deprecated` 资源统一由 `CleanupScheduler` 自动回收。
