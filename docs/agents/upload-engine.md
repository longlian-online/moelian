# 上传引擎包架构与开发契约（`@moelian/upload-engine`）

改动 `@moelian/upload-engine` 的四出口边界、媒体预处理 Worker、直传队列、章节导入器或服务端存储编排前读本文件。

本包定位为**服务于 Moelian 漫画与小说上传的专用深模块（Deep Module）**：只承接「文件解析 → 媒体预处理 → 浏览器直传对象存储 → 服务端存储一致性编排」，隔离数据库、鉴权、HTTP 框架与业务状态机（归属 `apps/api` 与 `apps/admin`）。

## 专题路由

- [upload-and-storage.md](../engineering/upload-and-storage.md) — 查阅全站四大上传业务链路、压缩档位表、EdgeOne CDN 样式/鉴权、限额常量或 COS 运维要求时读取
- [lint/boundaries.mts](../../lint/boundaries.mts) 与 [lint/environments.mts](../../lint/environments.mts) — 包内单向依赖、懒加载分包与 Worker 环境规则唯一执行真源

## 四个隔离出口与编译域

`packages/upload-engine/tsconfig.json` 通过 6 份 Project References 在编译期锁死同构、DOM、Web Worker 与 Node 边界：

| 子入口              | 编译域                        | 职责定位                                                                                                | 消费方与加载时机                                                          |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `./core`            | 纯 ES2024 同构                | 魔数检测（64B）、尺寸探测、缩放目标计算、存储键规范、`index.json` 校验与共享错误/取消工具               | `apps/admin`、`apps/api` 与包内全层                                       |
| `./client`          | 浏览器主线程 + 独立 Worker 域 | 薄组合根 `client/engine.ts`、多章直传队列、60 秒单飞续签、Worker 像素池与单图/理图工作流                | `apps/admin/src/features/upload/engine.ts` 首次触发上传或预处理时按需加载 |
| `./client/importer` | 浏览器主线程（与引擎解耦）    | 本地文件体检、ZIP 安全拦截、中日编码识别、单 TXT 正则分章与双格式冲突裁决，输出惰性 `ChapterUploadPlan` | `apps/admin` 预检弹窗首次打开时按需加载                                   |
| `./server`          | Node 纯存储层                 | 十原语存储端口 `ObjectStoragePort` 与五操作编排器 `UploadStorageOrchestrator`（零数据库、零 NestJS）    | `apps/api` 经 `StorageModule` 注入业务模块                                |

## 包内单向依赖拓扑（DAG）

跨层依赖严格自顶向下单向流动，禁止同层互引、逆向依赖或包名自引用（由 `lint/boundaries.mts` 强制拦截）：

```text
apps/admin ──▶ /client (engine.ts) ──▶ queue/ , workflows/  (二层互相隔离)
                  │                         │
                  │                         ▼
                  │                  transport/ , media/ (+ media/workers/)
                  │                                   │
apps/admin ──▶ /client/importer ──────────────┬───────┘
  (懒加载)                                     ▼
                                        client/shared/ (无 barrel 私有叶子)
                                              │
apps/api   ──▶ /server (orchestrator/) ──▶ storage-port.ts
                  │
                  └───────────────────────────┴──▶ /core ──▶ @moelian/contracts/common
```

- **客户端分层职责**：`engine.ts` 仅作组合根暴露扁平 API；`queue/` 管多章状态机、单章串行执行与 60 秒续签；`workflows/` 管单图资产与漫画理图批处理；`transport/` 抽象业务 API 端口与 XHR `PUT`；`media/` 管 2–4 个 Worker 与 8,000 万像素预算池（`media/workers/` 独立编译域，含图片双通道解码与按需动态加载的 `novel-processor.ts`）。
- **无 barrel 的 `client/shared/`**：仅作为内部私有叶子目录，禁止添加 `shared/index.ts` 或目录导入。急加载叶子（`abort.ts`、`bytes.ts`、`errors.ts`）严禁引入重型依赖；`chardet` 与 `@zip.js/zip.js` 分别限定在 `shared/encoding.ts` 与 `shared/zip-container.ts` 单文件白名单，只供 `importer/` 与 `media/workers/novel-processor.ts` 懒加载链路消费。
- **服务端依赖反转**：`server/storage-port.ts` 只定义十原语纯端口（不依赖 `orchestrator/` 或并发库）；`apps/api/src/infra/storage/object-storage.service.ts` 提供抽象类 `ObjectStorageService implements ObjectStoragePort`，由 COS / Local 驱动分别继承实现。

## 端到端控制流（浏览器直传）

**核心不变量：文件字节流由浏览器直传对象存储，不经过 `apps/api` 服务器带宽；`/server` 编排器不承接上传流或预签名签发，仅在落盘后执行验收、写时复制与清理。**

1. **体检分章（`/client/importer`）**：读取文件或 ZIP 目录头校验安全闸门并自然排序，产出轻量惰性 `ChapterUploadPlan`（不提前解压原图入内存）。
2. **入队预处理（`/client` → `queue/unit-prepare.ts` + `media/`）**：轮到该章执行时才按惰性 Reader 逐项读取；漫画在 Worker 内转 WebP 并对超长条漫自动切片，命名连续页码；小说动态加载 `novel-processor.ts` 解析 `.txt` / `.docx` 为 `index.json` 与压缩插图。
3. **申请直传通行证（`/client` → `apps/api`）**：提交标准化清单调用 `initUpload`，`apps/api` 校验业务规则、创建 `Pending` 资源并直接经 `ObjectStorageService` 签发 5 分钟预签名 `PUT` 地址。
4. **并发直传对象存储（`/client` → `queue/unit-upload.ts` + `transport/xhr-put.ts` → COS / Local）**：3 路并发 `XHR PUT` 直传；每页传完立即释放内存 `Blob`；超过 60 秒以章级 single-flight 合并调用 `presignUpload` 续签；若 `Pending` 会话满 30 分钟失效（`UPLOAD_STATE_CONFLICT`），清空会话自动重建重跑一次。
5. **验收与入库（`apps/api` → `/server`）**：浏览器调 `commitUpload` 通知完成，`apps/api` 调用 `/server` 的 `verifyChapterObjects` 列举目标目录核对文件名、字节数与小说插图闭合，验货通过后在数据库事务内激活 `Pending → Active`。
6. **传后维护（`apps/api` → `/server`）**：漫画在线理图与小说在线改字经 `promoteChapter` 并发写时复制保留文件至新 `UUIDv7` 目录并二次全量核验（小说改字同步经 `writeNovelIndex` 校验落盘）；过期或被替换的 `Pending` 目录由定时任务经 `deletePrefix` 按 1,000 条分批清理。

## 改动必须守住的不变量

- **单一真源归口**：扩展名守卫（`isAllowedMangaExt`、`isNovelSourceExt`、`isArchiveExt` 等）、压缩档位、`UPLOAD_LIMITS` 与错误码类型 `AppErrorCode` 统一消费 `@moelian/contracts/common`，跨端通用辅助收敛在 `core/`，不散落平行常量或重复 `Set`。
- **视图投影归属消费端**：`/client` 只暴露领域快照（`UploadEngineSnapshot`）；后台顶栏胶囊等 UI 派生视图归属 `apps/admin/src/features/upload/capsule.ts`，不向引擎内核塞入展示文案或 UI 状态字段。
- **单调时钟与墙钟分离**：超时窗口与传输速率计算使用注入的单调时钟 `monotonicNow`（默认 `performance.now()`）；实体时间戳（如 `createdAt`、`File.lastModified`）使用墙钟 `Date.now()`。
- **并发取消防悬挂**：并发队列任务在异常或外部取消时统一通过内部 `AbortController` 在任务入口短路退出，保持 `Promise.all` 在途收敛，不调用 `PQueue.clear()` 造成未决悬挂；`finally` 必解绑外部 `abort` 监听。
- **大文本编码截断边界**：`client/shared/encoding.ts` 对超过 64 KB 的截断样本验真须保持 `TextDecoder.decode(sample, { stream: isTruncated })`，防止第 65,536 字节切破多字节字符导致真实编码被淘汰。

## 验证清单

- **包内改动必跑**：`pnpm -F @moelian/upload-engine typecheck` 与 `pnpm -F @moelian/upload-engine test`（纯内存替身与合成媒体样本，零数据库、零 COS 密钥）。
- **边界或目录改动加跑**：`pnpm exec vitest run tests/lint/boundaries.spec.ts`；若移动或增删 Worker 路径，同步检查 `lint/environments.mts`。
- **导出或懒加载边界改动加跑**：`pnpm build:admin`（核对主包与懒加载分包归属）与 `pnpm build:api`。
