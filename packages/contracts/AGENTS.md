# packages/contracts/AGENTS.md

本文件适用于零构建同构契约包 `@moelian/contracts`（`@orpc/contract` + `@orpc/openapi` + Zod v4）。

## 错误契约单一真源（`src/errors.ts`）

- 遵循 oRPC v2 传输无关模型：`ErrorMapItem` 仅声明 `{ message?, data? }`，不放 HTTP `status`；HTTP 状态码映射统一通过 `ERROR_STATUS_MAP` 注入服务端运行期与 OpenAPI 生成器。
- `PUBLIC_ERRORS`、`AUTH_ERRORS`、`COMMON_ERRORS` 与 `APP_ERRORS` 仅建模预期内 4xx 错误；未预期 5xx 系统故障统一以真源常量 `INTERNAL_SERVER_ERROR_CODE` / `INTERNAL_SERVER_ERROR_MESSAGE` 与 `ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR` 表达，确保全站 5xx 在线协议中统一返回 `defined: false`。
- 新增领域错误只在 `DOMAIN_ERROR_SPECS` 增加一行 `{ status, message }`，由它自动派生 `DomainErrorCode`、`DOMAIN_ERRORS`（剥离 `status`）、`DOMAIN_ERROR_STATUS_MAP`、`APP_ERRORS` 与 `ERROR_STATUS_MAP`，不手写平行键表。
- 反向状态码表（`STANDARD_STATUS_TO_ERROR_CODE`）、标准错误中文兜底文案（`resolveStandardErrorMessage`）与状态码查询（`resolveErrorStatus`）统一在本模块派生并导出，供消费端直接复用。

## 契约编写与同构边界

- 本包为纯同构源码包，禁止导入 Node 内置模块、`@moelian/db`、Prisma 或任何前后端运行期框架（由 `lint/boundaries.mts` 强制拦截）。
- 全部路由采用 `inputStructure: 'detailed'`，字段严格 camelCase，时间戳使用 `z.iso.datetime()`，列表分页统一复用 `createPaginatedSchema`（`{ items, total }`）；写接口的 `body` 拆分为独立具名导出 Schema，供前端表单直接复用。
