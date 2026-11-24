# 读者账号、邮箱验证码与阅读数据

## 功能入口

顶部账号按钮提供用户名密码登录、邮箱验证码登录、两步注册和密码找回。
注册先验证邮箱，再设置用户名、密码；重置密码后返回登录。
账号菜单提供阅读记录、收藏和退出登录。

普通读者保存在 `Reader`，管理账号保存在 `User`。
两种身份共用会话 Cookie，切换身份时会替换当前会话。
读者身份不能访问后台管理接口或上传资源。

## 邮箱与密码规则

- 注册、登录和找回密码分别使用 `register`、`login`、`reset` 用途的验证码。
- 验证码是六位数字，数据库只保存绑定用途、邮箱的 HMAC 摘要。
- 默认有效期 600 秒；发送成功后，同一邮箱、同一用途冷却 60 秒。
- 验证码最多允许五次错误尝试，成功验证后消费；Redis 故障时拒绝继续。
- 注册用户名为 3–12 位英文字母、数字或下划线，允许纯数字，区分大小写。
- 注册和重置密码要求 8–64 位、含英文字母及数字，可使用半角英文符号。
- 密码不接受中文、全角字符、空白或表情；旧账号登录保留原有短密码兼容。
- 密码通过 bcrypt 哈希存储；登录失败默认在 900 秒内累计五次后锁定 900 秒。

注册与重置凭证在 Redis 中短期保存，默认有效期 600 秒，使用时绑定邮箱并取得独占租约。
重置凭证还绑定读者 ID 和会话版本。密码更新同时递增 `Reader.session_version`，
旧 Cookie 在后续访问会话、阅读记录或收藏接口时失效。

## 阅读记录与收藏

打开作品详情时记录浏览；收藏和历史数据按读者 ID 隔离。
浏览记录标题显示“用户名的浏览记录”。
阅读位置仍按账号保存在本机，不是跨设备云同步进度。
页面支持类型筛选、分页、删除及不可用作品提示。

## 本地与部署配置

需要 PostgreSQL、Redis 及支持 SMTP 的发信账号。
配置项的占位示例见根目录 `.env.example`：

- `DATABASE_URL`：目标 PostgreSQL 数据库。
- `NUXT_SESSION_PASSWORD`：会话加密配置。
- `NUXT_EMAIL_CODE_SECRET`：独立的验证码 HMAC 密钥，至少 32 个字符。
- `NUXT_REDIS_URL`：Redis 地址。
- `NUXT_SMTP_HOST`、`NUXT_SMTP_PORT`、`NUXT_SMTP_SECURE`、`NUXT_SMTP_USER`、`NUXT_SMTP_PASSWORD`、`NUXT_SMTP_FROM`：发信配置。
- `NUXT_EMAIL_CODE_TTL_SECONDS`、`NUXT_EMAIL_CODE_COOLDOWN_SECONDS`：验证码有效期、重发冷却。
- `NUXT_READER_PASSWORD_WINDOW_SECONDS`、`NUXT_READER_PASSWORD_MAX_ATTEMPTS`、`NUXT_READER_PASSWORD_LOCK_SECONDS`：密码登录限制。
- `NUXT_STORAGE_COS_READ_ONLY`：开启后拒绝 COS 写操作及清理任务，适合本地只读验证。

由维护者在确认目标数据库后应用本分支新增迁移，再生成 Prisma Client 和启动服务。
会话版本对应迁移为 `20261123010000_reader_session_version`；升级时保留此前迁移历史。
配置和迁移由部署环境提供，PR 不包含真实凭据或数据库数据。

## 代码位置

- 界面：`components/common/ReaderAuthDialog.vue`、`ReaderLibrary.vue`。
- 前端状态：`composables/useReaderAuth.ts` 与 `composables/reader-auth/`。
- API：`server/api/web/register/`、`session/`、`password-reset/`、`history/`、`favorites/`。
- 邮箱发送与验码：`server/service/email-verification.ts`、`server/repository/email-verification.ts`。
- 密码找回与会话校验：`server/service/password-reset.ts`、`reader-session-state.ts`。
- 邮件正文：`server/templates/email-code.html`。

单元测试覆盖验证码消费与并发、凭证生命周期、密码规则、会话失效、权限隔离及阅读数据。
需要专用数据库的上传集成测试由 `UPLOAD_TEST_DATABASE_URL` 单独启用。
