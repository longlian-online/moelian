# 管理端章节上传与收稿整理

管理端上传与预处理统一由跨端深模块 `@moelian/upload-engine` 驱动：漫画图片与小说稿源在浏览器 WebWorker（含 WASM 解码、长条漫切片与 WebP 编码）完成本机处理后，经预签名 URL 直传对象存储临时目录 `UploadStaging/{unitId}/`，封板核验后转正至正式产物目录 `ExtractManga/` 或 `ExtractNovel/`。旧版上传批次表、服务端 COS 解压回调及 NATS 消息处理均已移除，前台公开主站与历史存量 COS 对象零迁移。

## 双工作流与输入范式

| 工作流                     | 入口与适用场景                                                             | 典型路径                                                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **情景 1：收稿整理台**     | `/staging`（一级导航第 2 位，带未整理计数角标，并与 `/` 概览待办胶囊联动） | 拖入合集包/单话包、单话或多话漫画目录、小说稿件 -> 体检弹窗确认分组/跳过项 -> 后台直传并封板至共享暂存池 -> 跨站务认领既有作品或单层就地建书 -> 云端全画布剔除 `990*`/`998*`/`999*` 尾页、拖拽排页、原地补页或修改小说正文 -> 单话/批量转正发布 |
| **情景 2：单作直传与编辑** | 作品详情「章节」页（直传、单章替换与已入库改字）                           | 拖入单话或多话稿源 -> 体检弹窗可选同步发布与上架 -> 自动直传封板并转正；已入库小说章节可直接打开在线改字弹窗（`PUT /admin/chapters/{id}/novel-index`）写时复制更新正文并保留插图                                                                |
| **单图资源核验**           | 作品封面工作台、标签封面、个人头像弹窗                                     | 客户端经 `uploadEngine.uploadAsset()` 完成 `POST /admin/resources` -> `PUT` 直传 -> `POST /admin/resources/{id}/verify`（服务端 `headObject` 核验存在与字节数一致）后，再提交业务表单                                                           |

### 支持的 4 种标准输入范式

- **图片与目录**：单张/多张漫画图片（`webp`/`png`/`jpg`/`jpeg`/`bmp`/`avif`）或单章子文件夹（支持单层包装目录穿透）。
- **单层压缩包**：`.zip` / `.cbz`（懒读目录头，自动过滤 `__MACOSX` 等系统垃圾，支持 UTF-8、`0x7075` 与 GB18030 文件名解码）。
- **两层嵌套压缩包**：合集 `.zip` 内含多话子 `.zip`（最多 2 层嵌套，超层、加密或压缩比异常在体检阶段 Fail Fast 拒收）。
- **小说稿源**：`.docx`（解析正文与内嵌插图）、`.epub` 及 `.txt`（自动探测 UTF-8 / UTF-16 LE / GB18030 编码，支持中文数字分章正则与实时预览）。

## Fail Fast 闸门上限与续传机制

所有前后端上限均归口于 `@moelian/contracts/common` 的单一真源 `UPLOAD_LIMITS`：

| 指标                    | 真源常量                                                                                         | 上限值                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| 单输入源文件            | `MAX_INPUT_FILE_BYTES`                                                                           | 512 MB                                                              |
| 单输出产物文件          | `MAX_FILE_BYTES`                                                                                 | 50 MB                                                               |
| 单图资产（封面/头像）   | `MAX_SINGLE_ASSET_BYTES`                                                                         | 10 MB                                                               |
| 单章节输出文件数        | `MAX_FILES_PER_CHAPTER`                                                                          | 1,000（小说含 `index.json`）                                        |
| 单次导入最大章数        | `MAX_CHAPTERS_PER_IMPORT`                                                                        | 100                                                                 |
| 单批最大文件数 / 总字节 | `MAX_BATCH_FILES` / `MAX_BATCH_BYTES`                                                            | 10,000 文件 / 2,147,483,647 字节                                    |
| 压缩包安全闸门          | `MAX_ARCHIVE_NESTING_DEPTH` / `MAX_ARCHIVE_UNCOMPRESSED_BYTES` / `MAX_ARCHIVE_COMPRESSION_RATIO` | 最多 2 层 / 解压上限 2 GB / 压缩比 100 倍                           |
| 图片尺寸与内存预算      | `MAX_IMAGE_CANVAS_EDGE` / `MAX_IMAGE_FAST_PATH_PIXELS` / `MAX_IN_FLIGHT_DECODE_PIXELS`           | 单边 `16,383px` / 快速路径 6,000 万像素 / 在途总预算 8,000 万像素   |
| 超长条漫自动切片        | `MAX_LONG_STRIP_SLICE_HEIGHT`                                                                    | 高度超 `16,383px` 时由 CPU WASM 串行解码并按 `4,000px` 高度自动切片 |

- **OPFS / IndexedDB 原地断点续传**：转码产物落盘浏览器 OPFS，任务元数据持久化在 IndexedDB（按管理员会话命名空间隔离）。页面刷新或网络中断重连后自动检测待续传任务，经服务端已传对象比对跳过已完成分片，避免重复转码与重复建章。
- **跨站务共享暂存池与并发控制**：`StagingUnit` 对全部站务可见，不按上传人隔断。编辑标题、排页、选留与改字全路径校验 `version` 乐观锁（冲突返回 `409 UPLOAD_STATE_CONFLICT`）；转正事务严格按 `Work FOR UPDATE -> StagingUnit FOR UPDATE -> Chapter FOR UPDATE` 行锁序执行，杜绝多话并发转正死锁与序号冲突；单章替换同时校验 `original_product_id` 防止覆盖并发更新。
- **TTL 与定时垃圾回收**：`Uploading` 态 TTL 为 24 小时（查询续签），封板进入 `Ready` 态后保留 14 天；`Promoted` / `Discarded` / `Expired` 终态额外保留 10 分钟宽限期（避开 5 分钟预签名窗口），由 `CleanupScheduler` 按序执行 `stagingUnits -> resources -> sessions` 三步异常隔离清理。

## 部署与对象存储配置

部署前先备份数据库并执行前向 Prisma 迁移（包含新增 `StagingUnit` 及拆除旧暂存表的迁移），再构建发布：

```bash
pnpm install --frozen-lockfile
pnpm -F @moelian/db migrate:deploy
pnpm build:api
pnpm build:admin
```

- **产物目录契约不变**：转正时由 `@moelian/upload-engine/server` 的 `UploadStorageOrchestrator` 通过对象存储服务端复制重排至 `ExtractManga/`（六位连续零填充页码 `000001.webp`..`NNNNNN.webp`，自动跳过已剔除尾页）与 `ExtractNovel/`（`index.json` 与 `placeholder_N.<ext>`），无需修改前台阅读器或历史对象。
- **COS CORS 与 IAM 权限**：浏览器跨域规则必须放行本站源的 `PUT`、`HEAD`、`GET` 方法及 `Content-Type` 请求头；服务端凭据必须具备列举（`ListBucket`）、对象头检（`HeadObject`）、读写（`GetObject` / `PutObject`）、服务端复制（`CopyObject`）与删除对象权限。长期密钥严禁暴露在前端或公开配置中。
- **本地开发双驱动**：`STORAGE_DRIVER=local` 时自动启用 `LocalObjectStorageService` 与 `/__dev/storage/*`（仅限非生产环境），无 COS 密钥即可完成全链路直传与预览。

## 验证

常规静态检查、单测与双端生产构建：

```bash
pnpm check
pnpm test
pnpm build:api
node apps/api/tests/smoke/production-boot.mjs
pnpm build:admin
```

PostgreSQL 17 多连接并发锁与乐观锁集成测试默认跳过，需针对本机隔离测试库 `moelian_api_test` 显式传入 `API_TEST_DATABASE_URL` 运行（测试会自动清空隔离库数据）：

```bash
API_TEST_DATABASE_URL="postgresql://moelian:moelian@127.0.0.1:55432/moelian_api_test?schema=public" \
  pnpm exec vitest run apps/api/tests/integration/staging-units.spec.ts
```
