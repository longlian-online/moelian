# 通用动态配置规范（`modules/app-configs`）

本文档定义 `@moelian/api` 通用动态 KV 配置模块（`AppConfigsModule` / `AppConfigsService`）的数据模型、Cache-Aside 缓存策略、键命名约定与新业务接入方式。

---

## 1. 定位与边界：动态配置 vs 环境变量

| 维度           | 环境变量（`infra/config/AppConfigService`）                             | 动态 KV 配置（`modules/app-configs/AppConfigsService`）                            |
| -------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **适用内容**   | 部署期基础设施参数（DB/Redis URL、端口、JWT 密钥、COS 凭据、OTel 开关） | 运行期可由管理后台热调的业务参数（推荐配比、业务阈值、功能开关等）                 |
| **变更方式**   | 修改环境变量并重启进程                                                  | 管理端写接口实时生效，支持版本历史、备注与一键回滚                                 |
| **存储与容错** | 进程启动期一次性解析校验                                                | PostgreSQL `AppConfig` 持久真源 + Redis Cache-Aside 读缓存                         |
| **模块形态**   | `@Global()` 纯技术底座                                                  | 常规业务模块（非 `@Global()`），消费模块须在 `imports` 显式引入 `AppConfigsModule` |

> [!IMPORTANT]
> `AppConfig` 表的写归属唯一归口 `modules/app-configs`（受 `tests/lint/api-architecture.spec.ts` 门禁保护），其他业务模块禁止直接写 `db.orm.public.AppConfig`，统一通过注入 `AppConfigsService` 访问。

---

## 2. 数据模型（单表 Append-Only 快照）

`AppConfig` 采用单表不可变追加快照模型（定义见 [app-configs.prisma](../../packages/db/contract/app-configs.prisma)），同时承担当前生效值与历史版本查询，无冗余历史表与双写：

| 字段          | 类型与约束                          | 说明                                                                 |
| ------------- | ----------------------------------- | -------------------------------------------------------------------- |
| `id`          | `Int @id @default(autoincrement())` | 自增主键                                                             |
| `key`         | `String`                            | 配置键，命名遵循 `<domain>.<name>`（如 `recommendation.config`）     |
| `version`     | `Int @default(1)`                   | 同 `key` 下单调递增版本号，`@@index([key, version], unique: true)`   |
| `value`       | `Json`                              | 经 Zod Schema 严格校验后的结构化配置载荷（建议包含 `schemaVersion`） |
| `note`        | `String @default("")`               | 变更备注或自动生成的回滚备注（如 `回滚至 v1`）                       |
| `operator_id` | `Int?`                              | 操作管理员 ID（外键 `Admin.id`，`onDelete: SetNull`）                |
| `created_at`  | `DateTime`                          | 快照创建时间                                                         |

- **索引**：`@@index([key, sort(version, Desc)])` 保障当前生效版本查询（`WHERE key = ? ORDER BY version DESC LIMIT 1`）与历史分页查询均走单索引扫描。
- **回滚语义**：`rollback(key, targetVersion)` 不会删除或覆盖历史行，而是读取 `targetVersion` 的 `value` 后追加一条 `version = latest + 1` 的新行，保证审计链完整。

---

## 3. 读写与 Cache-Aside 缓存策略

```mermaid
sequenceDiagram
    participant Biz as 业务 Service
    participant Svc as AppConfigsService
    participant R as Redis (TTL 24h)
    participant PG as PostgreSQL (AppConfig)

    Note over Biz,PG: 读路径 get(key, schema, defaultValue)
    Biz->>Svc: get(key, schema, defaultValue)
    Svc->>R: GET {prefix}:app-config:{key}
    alt 缓存命中
        R-->>Svc: { version, rawValue }
    else 缓存未命中 / Redis 不可用
        Svc->>PG: SELECT ... WHERE key = ? ORDER BY version DESC LIMIT 1
        PG-->>Svc: 最新快照或 null (回落 defaultValue)
        Svc-->>R: SET {prefix}:app-config:{key} EX 86400 (失败降级告警)
    end
    Svc-->>Biz: { version, value (Zod 校验) }

    Note over Biz,PG: 写路径 set / rollback
    Biz->>Svc: set(key, value, { schema, note, operatorId })
    Svc->>PG: 事务内按 key 加事务级咨询锁，查 max(version) 并 INSERT version + 1（唯一键冲突有界重试）
    Svc-->>R: DEL {prefix}:app-config:{key} (写后删缓存，防并发乱序覆写)
```

- **Redis Key**：`${prefix}:app-config:${key}`，TTL 固定 `24 小时`（`86_400s`）。
- **并发写一致性**：写事务内通过 `pg_advisory_xact_lock(hashtext('app_config'), hashtext(key))` 串行化同键写入，并对 `AppConfig_key_version_key` 唯一键冲突（PostgreSQL `23505`）提供最多 3 次有界乐观重试（仍冲突返回 `409 CONFIG_VERSION_CONFLICT`），避免并发发布落为 `500`。
- **为什么写后删缓存而非写后覆写**：避免并发写入按 `v1 -> v2` 落库但缓存按 `v2 -> v1` 逆序覆盖导致脏数据常驻；缓存回填统一收敛在 `get()` 单一入口。
- **不引入进程内本地缓存**：多副本部署下避免节点间出现短暂配置视图不一致；配置读取已由 Redis 24h 缓存承接。
- **容错与 Schema 演进**：
  - Redis 异常或未配置 `REDIS_URL` 时自动记脱敏告警并回源 PostgreSQL；
  - 读出载荷通过传入的 Zod `schema.safeParse(...)` 校验，若结构演进导致旧快照不兼容且未配默认值，安全回落至 `defaultValue` 避免线上崩溃。

---

## 4. 新业务接入指南（3 步清单）

1. **定义契约真源**：在 `packages/contracts/src/common/` 定义配置的 Zod Schema（推荐包含 `schemaVersion: z.literal(1)`）与 `DEFAULT_*_CONFIG` 常量，供后端校验与管理后台表单复用。
2. **显式导入模块**：在业务模块的 `*.module.ts` 中 `imports: [AppConfigsModule]`，并在业务常量文件中声明唯一配置键（`<domain>.<name>`，例如 `recommendation.config`）。
3. **封装业务配置 Service**：注入 `AppConfigsService`，对外仅暴露强类型业务方法：
   - 在线高频读走 `appConfigs.get(KEY, Schema, DEFAULT)`（走 Redis Cache-Aside）；
   - 管理后台详情页走 `appConfigs.getDetail(KEY, Schema, DEFAULT)`（直查 PG 返回操作人、备注与更新时间）；
   - 发布、历史列表与一键回滚直接委托 `appConfigs.set(...)`、`appConfigs.listHistory(...)`、`appConfigs.rollback(...)`。

参考落地实现：`apps/api/src/modules/recommendations/recommendation-config.service.ts`。
