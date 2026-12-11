# 读者注册与登录

## 范围与入口

主站 `/account` 提供登录和注册切换，`/account?mode=register` 直接打开注册。桌面导航和移动端侧栏提供用户入口，登录后显示用户名，菜单可退出当前会话。`redirect` 只接受站内地址，账号页默认回到 `/manga`。

本阶段只处理读者注册、登录、当前身份查询和退出。管理员继续通过 `Admin` / `AdminRefreshSession` 与 `/auth/*` 登录；读者凭证不能调用管理接口。浏览记录、收藏、资料编辑、找回密码均未实现。

## 数据与安全边界

- `Reader` 存储归一化为小写的唯一用户名、唯一邮箱、Argon2id 密码哈希与账号状态。用户名为 3～24 位英文、数字和下划线。注册密码为 8～64 位可见 ASCII 字符，允许半角标点，禁止空格、中文和全角符号。登录校验非空、最多 64 位和允许的字符，短密码交给后端验证，凭证不匹配时提示“账号或密码错误”。前后端共用契约校验。
- `ReaderSession` 存储随机 32 字节凭证的 SHA-256 哈希、用户外键、过期时间和撤销时间。每次登录创建新会话，同浏览器旧会话同时撤销，其他设备的会话保持有效。会话固定有效 7 天，第一版不自动延期。
- `ReaderEmailVerification` 每个邮箱最多一条注册挑战。六位验证码有效 10 分钟，60 秒发送冷却通过原子 UPSERT 跨进程生效，错误尝试最多 5 次。HMAC-SHA256 使用 API 私有密钥和读者注册专用上下文，库中不存验证码原文。
- 验证码使用行锁检查。错误尝试在事务外抛出业务异常，确保计数真正提交；正确验证码的删除、账号创建与会话创建处于同一事务。重复用户名或邮箱导致事务回滚，不吞掉验证码。
- Cookie 名为 `moelian_reader`，路径 `/reader`，Host-only、HttpOnly、SameSite=Lax，生产强制 Secure。API 所有读者写操作要求可信 Origin；`CORS_ALLOWED_ORIGINS` 必须包含主站完整 Origin。
- 主站独立 `useReaderApi()` 使用 `credentials: include`，公开作品 API 仍使用 `credentials: omit`。主站和 API 应部署在同站点 HTTPS 域名下；跨站部署需要同源反向代理，不能依赖第三方 Cookie。
- 登录身份只在浏览器挂载后查询，不写进公开页面 SSR 缓存。读者接口统一 `Cache-Control: private, no-store`，每次身份查询检查数据库会话有效期、撤销状态与账号状态。
- API 对验证码、注册与登录分别限制同 IP 请求频率。凭证不写 localStorage，不进入业务日志。

## 接口

| 方法 | 路径                          | 请求 / 返回                                                |
| ---- | ----------------------------- | ---------------------------------------------------------- |
| POST | `/reader/auth/register/check` | 用户名或邮箱 / 各字段是否已注册                            |
| POST | `/reader/auth/code`           | 邮箱 / 重新发送等待秒数                                    |
| POST | `/reader/auth/register`       | 用户名、邮箱、密码、验证码 / 用户 ID 与用户名，设置 Cookie |
| POST | `/reader/auth/login`          | 用户名或邮箱、密码 / 用户 ID 与用户名，设置 Cookie         |
| GET  | `/reader/me`                  | Cookie / 用户 ID 与用户名；无效返回 401                    |
| POST | `/reader/auth/logout`         | Cookie / 204，撤销会话并清除 Cookie                        |

注册和登录字段定义位于 `packages/contracts/src/reader/`，后台业务位于 `apps/api/src/modules/readers/`，页面与表单位于 `apps/main/app/pages/account.vue` 和 `apps/main/app/components/account/`。

注册表单在输入停顿后检查用户名和邮箱，冲突提示显示在对应输入框下方。验证码接口会拒绝已注册的邮箱，提交注册时仍由数据库唯一约束处理并发冲突。

后端由 `readers.module.ts` 统一装配。`reader-registration.service.ts` 处理注册事务，`reader-login.service.ts` 处理登录，`reader-code-*.service.ts` 分别处理验证码预留、发送和核销，`reader-sessions.service.ts` 管理会话，`reader-session-lookup.service.ts` 查询当前身份。接口请求校验和 Cookie 操作集中在 `reader-http.service.ts`，邮件投递位于 `infra/mail/`。

## 本地运行

在项目目录执行：

```powershell
pnpm dev --main --admin --env local
```

编排器会同步新增迁移，启动 API、主站和后台。主站打开 `http://localhost:3000/account`，本地统一使用 `localhost`，不要混用 `127.0.0.1`。

local 模式默认 `MAIL_DRIVER=file`。点“获取验证码”后，页面提示打开项目 `.local/mail/`，在最新 JSON 文件的 `text` 中查看六位码。这些文件已被 `.local/` 忽略规则排除在 Git 外。正式环境不能启用文件邮箱。

## Redis 验证码

在项目根目录的 `.env.local` 设置 `REDIS_URL=redis://127.0.0.1:6379`，重启开发服务。启动摘要中的 `Codes: Redis` 表示已选择 Redis 存储。留空时使用 PostgreSQL 的 `ReaderEmailVerification` 表。生产环境可通过 API 的私有环境变量配置 `REDIS_URL`，支持 `rediss://`。

Redis 以 10 分钟的自动过期时间保存验证码哈希及尝试次数。同一邮箱在 60 秒内只能发送一次。注册时先原子占用验证码，再在 PostgreSQL 创建账号和会话。提交成功后删除验证码，事务回滚后释放占用，仍有效的验证码可以重用。发码和校验阶段的连接错误会使请求失败。提交后的清理失败时，Redis 会自动过期相关记录。

## SMTP

在部署私有环境变量或个人本地配置中提供以下设置；真实密钥不要入库：

```dotenv
MAIL_DRIVER=smtp
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=account@example.com
SMTP_PASSWORD=<邮箱服务的授权码>
MAIL_FROM=moelian <account@example.com>
```

465 端口使用隐式 TLS，其他端口要求 STARTTLS。修改 `.env.local` 后需要重启开发服务，启动摘要显示 `Mail: SMTP` 表示已加载。SMTP 接收验证码邮件后，页面会提示检查收件箱和垃圾邮件。服务商拒绝邮件或请求失败时，页面提示失败，可重新尝试。

新增迁移为 `20261211000000_add_reader_accounts`，仅新增读者相关表，不重建原有表。生产仍通过现有 `prisma migrate deploy` 流程部署。

## 验证

`apps/api/tests/unit/modules/readers.spec.ts` 使用真实 Prisma 与 PGlite 回放迁移，覆盖验证码竞争与重放、错误次数、账号唯一性、事务回滚、登录校验、禁用账号、会话过期与撤销、Cookie 属性和来源检查。契约校验和站内跳转分别由 contracts / main 测试覆盖。
