# 跨端契约包规范（`@moelian/contracts`）

改动零构建同构契约包 `@moelian/contracts`（`@orpc/contract` + `@orpc/openapi` + Zod v4）中的接口定义、错误表、站点时区或请求体上限元数据前读本文件。

## 错误契约单一真源（`src/errors.ts`）

- 遵循 oRPC v2 传输无关模型：`ErrorMapItem` 仅声明 `{ message?, data? }`，不放 HTTP `status`；HTTP 状态码映射统一通过 `ERROR_STATUS_MAP` 注入服务端运行期与 OpenAPI 生成器。
- `PUBLIC_ERRORS`、`AUTH_ERRORS`、`COMMON_ERRORS` 与 `APP_ERRORS` 仅建模预期内 4xx 错误；未预期 5xx 系统故障统一以真源常量 `INTERNAL_SERVER_ERROR_CODE` / `INTERNAL_SERVER_ERROR_MESSAGE` 与 `ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR` 表达，确保全站 5xx 在线协议中统一返回 `defined: false`。
- 新增领域错误只在 `DOMAIN_ERROR_SPECS` 增加一行 `{ status, message }`，自动派生 `DomainErrorCode`、`DOMAIN_ERRORS`（剥离 `status`）、`DOMAIN_ERROR_STATUS_MAP`、`APP_ERRORS` 与 `ERROR_STATUS_MAP`，不手写平行键表。
- 反向状态码表（`STANDARD_STATUS_TO_ERROR_CODE`）、标准错误中文兜底文案（`resolveStandardErrorMessage`）与状态码查询（`resolveErrorStatus`）统一由本模块派生并导出，供消费端直接复用。

## 时间与时区单一真源（`src/common/time.ts`）

- 站点业务时区常量 `SITE_TIME_ZONE`（`'Asia/Shanghai'`）、`DAY_MS`、`IsoDateTimeSchema`、`SiteDateSchema`、`formatSiteDate`、`formatSiteDateTime`、`siteDayStart`、`siteDayRange` 与 `isValidSiteDate` 统一归口至 `src/common/time.ts` 并通过 `@moelian/contracts/common` 导出；私有 `+08:00` 偏移不对外导出，由单测与 `SITE_TIME_ZONE` 交叉校验。
- 格式化完全基于标准 `Intl.DateTimeFormat` + `formatToParts()` + `hourCycle: 'h23'`，不引入外部日期库，保证 Node（SSR/API）与浏览器（CSR）输出一致。
- 本模块仅承载标准时间原语与固定格式 `YYYY-MM-DD` / `YYYY-MM-DD HH:mm(:ss)`，不放相对时间（如「3 分钟前」）或带 UI 文案的本地化逻辑。

## 图片压缩策略与 URL 归一化单一真源（`src/common/image-compression.ts`、`src/common/image-url.ts`）

- 分场景图片像素上限与 WebP 质量统一定义在 `IMAGE_COMPRESSION_PROFILES`（通过 `@moelian/contracts/common` 导出），自动派生 `ImageCompressionProfileKey`、`ImageCompressionProfile`、`AdminSingleAssetProfileKey` 与 `UploadEngineCompressionProfileKey`；`src/user/schemas.ts` 的 `USER_AVATAR_SIDE` 直接从此派生，不散落裸质量数值，也不向 `UPLOAD_LIMITS` 追加键位。
- 读取端图片样式分隔符 `IMAGE_DELIVERY_STYLE_SEPARATOR`（`'!'`）与路径归一化工具 `stripImageStyleSuffix`、`normalizeImageResourceKey` 归口在 `src/common/image-url.ts`，供后端签名器、主站与管理后台统一共用样式后缀与临时签名剥离口径。

## 路由请求体上限与动态限流元数据（`src/body-limit.ts`、`src/rate-limit-meta.ts`）

- 需要收紧或显式声明 JSON 请求体字节上限的写接口，直接在契约 `.meta(openapi(...), bodyLimit({ maxBytes, strict? }))` 声明，不把业务路由路径硬编码到服务端中间件。
- 服务端 `BoundedJsonMiddleware` 通过 `collectBoundedJsonRoutes(contract)` 自动递归遍历契约树派生 `DEFAULT_BOUNDED_JSON_ROUTES`（默认 `strict: true`，缺失 OpenAPI `method` / `path` 元数据时启动期立即抛错）。
- 全站动态限流目录通过 `rateLimit({ key?, label?, unit?, featured?, defaultRule })` 与 `collectRateLimitCatalog(contract)` 从契约自动派生（默认纳入 `public` / `user` / `auth` 全部路由并排除 `admin`），通用规则模型与合并函数归口 `src/common/rate-limit.ts`，详见 [rate-limiting.md](../engineering/rate-limiting.md)。

## 契约编写与同构边界

- 本包为纯同构源码包，严禁导入 Node 内置模块、`@moelian/db`、Prisma 或任何前后端运行期框架（由 `lint/boundaries.mts` 强制拦截）。
- 契约按业务与鉴权域分为 `public`（匿名公开只读）、`user`（读者单 Cookie 会话，使用 `userBase` + `userSessionCookie` 安全方案，严格挂在 `/user/*` 前缀下，见 [user-accounts.md](../engineering/user-accounts.md)）、`auth` 与 `admin`（管理端 JWT + Refresh Cookie）。
- 全部路由采用 `inputStructure: 'detailed'`，字段严格 `camelCase`，时间戳统一复用 `IsoDateTimeSchema`（`z.iso.datetime()`），列表分页统一复用 `createPaginatedSchema`（`{ items, total }`）；写接口的 `body` 拆分为独立具名导出 Schema，供前端表单直接复用。
