# 管理端章节直传与资源上传

管理端上传与预处理统一由跨端深模块 `@moelian/upload-engine` 驱动。漫画图片与小说稿源在浏览器 WebWorker（含 WASM 解码、长条漫切片与 WebP 编码）完成本机处理后，经预签名 URL 直接上传至正式产物目录 `ExtractManga/work-{workId}/{uuidv7}/` 或 `ExtractNovel/work-{workId}/{uuidv7}/`，随后经 `commitUpload` 核验并原子入库。

旧版云端暂存整理台（`/staging`、`StagingUnit`、`UploadStaging/`）、尾页自动检测、OPFS/IndexedDB 跨刷新缓存、服务端 COS 解压回调及 NATS 消息处理均已移除，前台公开主站与历史存量 COS 对象零迁移。

## 上传工作流与输入范式

| 工作流           | 入口与适用场景                                  | 典型路径                                                                                                                                                                                                                      |
| ---------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **单作章节直传** | 作品详情「章节」页（新增单话/多话、单章替换）   | 拖入单话或多话稿源 -> 体检弹窗确认章节、双格式冲突与长篇 TXT 分章 -> 可选同步发布与上架 -> `initUpload` 建 `Pending` 资源 -> 预签名直传最终目录 -> `commitUpload` 核验激活并原子落盘                                          |
| **漫画在线理图** | 作品详情「章节」页 / 漫画灯箱预览（已入库漫画） | 打开「编辑页面」弹窗进行拖拽调序、剔除/恢复、拖入补图与单页替换 -> 新增页仅直传目标页码槽位（`POST /admin/chapters/{id}/manga-pages/uploads`）-> `PUT /admin/chapters/{id}/manga-pages` 写时复制保留页并原子切换 `product_id` |
| **小说在线改字** | 作品详情「章节」页（已入库小说章节）            | 打开在线改字弹窗编辑段落与插图顺序 -> `PUT /admin/chapters/{id}/novel-index` 写时复制（COW）新产物目录，保留既有插图并原位切换 `product_id`，旧产物降为 `Pending` 待回收                                                      |
| **单图资源核验** | 作品封面工作台、标签封面、个人头像弹窗          | 客户端经 `uploadEngine.uploadAsset()` 完成 `POST /admin/resources` -> `PUT` 直传 -> `POST /admin/resources/{id}/verify`（服务端 `headObject` 核验存在与字节数一致）后，再提交业务表单                                         |

### 支持的 3 种单作输入范式

- **范式 B（`B_MANGA_MULTI`）**：多话漫画目录、多个章节压缩包（`.zip` / `.cbz`）或两层嵌套合集包（最多 2 层嵌套，懒读目录头并自动过滤 `__MACOSX` 等系统噪音，支持 UTF-8、`0x7075` 与 GB18030 文件名解码）。
- **范式 C（`C_MANGA_SINGLE`）**：单话漫画散图、单话图片目录或单话压缩包（`webp` / `png` / `jpg` / `jpeg` / `bmp` / `avif`，支持单层包装目录穿透与单章原位替换）。
- **范式 D（`D_NOVEL`）**：小说 `.docx`（解析正文与内嵌插图）、`.epub`、多文件 `.txt`、长篇单 `.txt`（自动探测 UTF-8 / UTF-16 LE / GB18030 编码，支持中文数字分章正则与实时预览）或小说 `.zip` 包；同名 `.txt` + `.docx` 双格式冲突在预检弹窗显式择一。

## Fail Fast 闸门上限与会话内续传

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

- **三段直传端点（`adminContract.chapters`）**：
  - `POST /admin/works/{workId}/chapters/uploads`（`initUpload`，512 KB 上限）：校验清单（漫画 6 位连续页码 `000001.<ext>..NNNNNN.<ext>`；小说唯一 `index.json` + 插图）与新建模式标题冲突，创建 `Pending` `Resource` 记录并返回预签名 PUT 地址；替换模式同时返回 `originalProductId` 乐观锁快照。
  - `POST /admin/works/{workId}/chapters/uploads/{resourceId}/presign`（`presignUpload`，256 KB 上限）：为未上传完的剩余文件续签 5 分钟预签名 PUT 地址，并刷新 `Pending` 资源的 `updated_at` 租期防止长传被 GC 回收。
  - `POST /admin/works/{workId}/chapters/uploads/{resourceId}/commit`（`commitUpload`，512 KB 上限）：经 `UploadStorageOrchestrator.verifyChapterObjects` 核验对象存在、字节数及小说索引引用闭合后，在事务内按 `Work FOR UPDATE -> Chapter FOR UPDATE` 锁序激活 `Resource(Pending -> Active)` 并创建或替换章节。
- **会话内断点续传与内存释放**：单章节转码后的 `Blob` 保存在内存队列中，每页 `PUT` 成功后立即释放该页 `Blob` 降低内存峰值；网络波动自动重试、超 60 秒自动合并 single-flight `presignUpload` 仅续签剩余文件；同标签页内暂停、恢复或失败重试跳过已传文件，若超过 30 分钟被后端 GC 回收则自动重新初始化并续传。切页不中断上传，`useUploadBeforeUnloadGuard` 在上传进行中拦截误关标签页；刷新页面不保留历史队列。
- **单章替换并发防护与定时垃圾回收**：单章替换在提交时省略 `title`（保留并发修改后的最新章节标题）并校验 `originalProductId`（冲突返回 `409 UPLOAD_STATE_CONFLICT`），成功后将旧产物 `Resource` 降为 `Pending`。所有未提交或已替换的 `Pending` 目录资源在 30 分钟后由 `CleanupScheduler`（`resources -> sessions` 两步异常隔离清理）按前缀自动回收。

## 部署与对象存储配置

部署前先备份数据库并执行前向 Prisma 迁移（包含删除 `StagingUnit` 表与 `StagingUnitStatus` 枚举的迁移），再构建发布：

```bash
pnpm install --frozen-lockfile
pnpm -F @moelian/db migrate:deploy
pnpm build:api
pnpm build:admin
```

- **历史暂存目录一次性清理**：拆表后 `CleanupScheduler` 不再扫描 `StagingUnit` 清理历史 `UploadStaging/` 对象；生产/SIT 部署前可先运行既有清理，或在腾讯云 COS 控制台配置一次性 `UploadStaging/` 前缀清理规则，不影响存量 `ExtractManga/`、`ExtractNovel/`、`Cover/`、`Avatar/` 对象。
- **产物目录契约不变**：直传产物直接落入 `ExtractManga/work-{workId}/{uuidv7}/`（六位连续零填充页码 `000001.webp`..`NNNNNN.webp`）与 `ExtractNovel/work-{workId}/{uuidv7}/`（`index.json` 与 `placeholder_N.<ext>`）；漫画在线理图（`ExtractManga/chapter-{id}/{uuidv7}/`）与小说在线改字 COW 均复用 `UploadStorageOrchestrator.promoteChapter` 服务端复制保留文件并原子切换 `product_id`，前台阅读器与历史对象零变更。
- **COS CORS 与 IAM 权限**：浏览器跨域规则必须放行本站源的 `PUT`、`HEAD`、`GET` 方法及 `Content-Type` 请求头；服务端凭据必须具备列举（`ListBucket`）、对象头检（`HeadObject`）、读写（`GetObject` / `PutObject`）、服务端复制（`CopyObject`）与删除对象权限。长期密钥严禁暴露在前端或公开配置中。
- **本地开发双驱动**：`STORAGE_DRIVER=local` 时自动启用 `LocalObjectStorageService` 与 `/__dev/storage/*`（仅限非生产环境），无 COS 密钥即可完成全链路直传与预览。

## 验证

常规静态检查、单测与生产构建：

```bash
pnpm check
pnpm test
pnpm build:api
node apps/api/tests/smoke/production-boot.mjs
pnpm build:admin
```

PostgreSQL 17 多连接并发锁、标题互斥、单章替换乐观锁与 GC 抢占集成测试默认跳过，需针对本机隔离测试库 `moelian_api_test` 显式传入 `API_TEST_DATABASE_URL` 运行（测试会自动清空隔离库数据）：

```bash
API_TEST_DATABASE_URL="postgresql://moelian:moelian@127.0.0.1:55432/moelian_api_test?schema=public" \
  pnpm exec vitest run apps/api/tests/integration/chapter-uploads.spec.ts
```
