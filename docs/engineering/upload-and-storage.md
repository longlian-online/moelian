# 上传引擎与对象存储契约（`@moelian/upload-engine`）

管理端章节上传、在线理图/改字、单图资产核验与对象存储双驱动统一由跨端深模块 `@moelian/upload-engine` 驱动。改动 `@moelian/upload-engine`、后端存储驱动、章节直传事务或后台上传工作流前读本文件。

## 架构分层与双存储驱动

- **厂商无关纯原语端口（`ObjectStoragePort` / `ObjectStorageService`）**：
  - 接口 `ObjectStoragePort` 定义在 `@moelian/upload-engine/server`；
  - `apps/api/src/infra/storage/` 提供抽象 DI 基类 `ObjectStorageService` 与两套驱动实现：
    - `CosObjectStorageService`（生产 / SIT）：仅暴露签名、头检、读写、列举、复制与删除原语，零业务前缀、业务枚举、`AppError` 或重试编排；
    - `LocalObjectStorageService`（仅非生产本地开发，`STORAGE_DRIVER=local`）：与 COS 共享同一纯原语契约，并在 `/__dev/storage/*` 验签与流式读写边界抛 `AppError`，零 COS 密钥即可跑通全链路直传与预览。
- **服务端编排器（`UploadStorageOrchestrator`）**：由 `@moelian/upload-engine/server` 提供，经 `@Global()` `StorageModule`（令牌 `UPLOAD_STORAGE_ORCHESTRATOR`）注入业务模块，负责章节产物目录核验（`verifyChapterObjects`）、写时复制升级（`promoteChapter`，支持联合核验 `preExistingFiles`）、前缀回收（`deletePrefix`）、小说索引写入（`writeNovelIndex`）与单图核验（`verifySingleAsset`）。
- **客户端预处理与直传引擎（`@moelian/upload-engine/client`）**：纯业务无关的文件预处理与直传执行层——按单向 DAG 分治为 `shared/`（无 barrel 私有叶子）、`transport/`（端口/重试/XHR）、`media/`（像素预算 Worker 池与独立 WebWorker 编译域 `media/workers/`）、`queue/`（多章状态机与 60 秒单飞续签）与 `workflows/`（单图与漫画理图），经薄组合根 `client/engine.ts` 暴露扁平接口与 `useSyncExternalStore` 领域快照（顶栏胶囊视图投影归属 `apps/admin/src/features/upload/capsule.ts`）。管理端经懒加载门面（`apps/admin/src/features/upload/engine.ts`）按需加载，包内单向依赖与懒加载分包红线由 [lint/boundaries.mts](../../lint/boundaries.mts) 强制守卫。
- **业务章节导入层（`@moelian/upload-engine/client/importer`）**：与引擎内核解耦的扁平章节体检与分章器，仅依赖 `core/` 与 `client/shared/`，随预检弹窗（`UploadPreFlightDialogSlot`）首次打开时按需加载，产出标准化 `ChapterUploadPlan` 交由 `uploadEngine.enqueueChapters()` 执行。

## 对象目录布局与四大上传工作流

正式对象目录固定为 `Cover/`、`Avatar/`、`ExtractManga/`（六位连续零填充页码 `000001.<ext>..NNNNNN.<ext>`）与 `ExtractNovel/`（唯一 `index.json` 与 `placeholder_N.<ext>`）：

| 工作流           | 适用场景                                | 核心链路与产物路径                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **单作章节直传** | 作品详情「章节」页新增单/多话或单章替换 | 浏览器预处理 → 预检弹窗确认 → `POST /admin/works/{workId}/chapters/uploads` 建 `Pending` 资源（`ExtractManga/work-{workId}/{uuidv7}/` 或 `ExtractNovel/work-{workId}/{uuidv7}/`）→ 预签名 `PUT` 直传 → `commit` 经 `verifyChapterObjects` 核验后在事务内激活 `Pending → Active` 并原子落盘（漫画页宽高同步写入 1:1 扩展表 `MangaResourceMeta`，随 `Resource` 级联删除；小说插画探测真实渲染 `width`/`height` 随 `index.json` 的 `img` 块持久化） |
| **漫画在线理图** | 已入库漫画调序、剔除、补图与单页替换    | 新增页直传目标槽位（`POST /admin/chapters/{id}/manga-pages/uploads`）→ `PUT /admin/chapters/{id}/manga-pages` 经 `promoteChapter` 写时复制保留页至 `ExtractManga/chapter-{id}/{uuidv7}/`，同步映射保留页与新增页宽高至新 `MangaResourceMeta`，按 `Work → Chapter` 锁序切换 `product_id` 并将旧资源降为 `Pending`                                                                                                                                 |
| **小说在线改字** | 已入库小说段落与插图编辑                | `PUT /admin/chapters/{id}/novel-index` 经 `promoteChapter` 写时复制保留插图至 `ExtractNovel/chapter-{id}/{uuidv7}/` 并原位切换 `product_id`，落盘新 `index.json` 前由前后端双重保活并从旧 `index.json` 回填保留插图已有 `width`/`height`，旧资源降为 `Pending` 待回收                                                                                                                                                                            |
| **单图资源核验** | 作品封面、默认封面、标签封面、个人头像  | `uploadEngine.prepareAsset()`（Worker 内一步裁切/旋转/等比缩放并编 WebP）→ `uploadEngine.uploadAsset({ kind, profile })`（已合规静态 WebP 零重编直传，超尺寸或非 WebP 自动按策略压缩；输入允许至 `MAX_FILE_BYTES`，输出严控 `MAX_SINGLE_ASSET_BYTES`）：`POST /admin/resources` → 预签名 `PUT` 直传 → `POST /admin/resources/{id}/verify`（服务端 `headObject` 核验存在与字节数一致）后才允许绑定业务记录                                        |

### 三种扁平章节输入形态

- **`MANGA_MULTI`**：单层并列章节子目录、多个并列单层压缩包（`.zip` / `.cbz`）或单个内含并列章节目录的 `.zip`（仅过滤 `__MACOSX` / `.DS_Store` 等系统垃圾，原生 `Intl.Collator` 自然排序，保留原始目录/文件名不自动洗词；显式拒绝嵌套套娃压缩包与混杂层级）。
- **`MANGA_SINGLE`**：单话漫画散图、单话目录或单话压缩包（`webp` / `png` / `jpg` / `jpeg` / `bmp` / `avif`，兼容操作系统压缩产生的单层包装目录与单章原位替换）。
- **`NOVEL`**：`.docx`（解析正文与内嵌插图）、多 `.txt`、长篇单 `.txt`（基于 `chardet` ICU 模型的中日编码白名单检测，支持 UTF-8 / UTF-16 / GB18030 / Shift_JIS / Big5 / EUC-JP，支持中文数字分章正则与实时预览）或单层小说 `.zip`；同名 `.txt` + `.docx` 双格式冲突在预检弹窗显式择一（不支持 `.epub`）。

## 图片压缩策略与执行归属

全站分场景写入端压缩参数唯一声明在 `@moelian/contracts/common` 的 `IMAGE_COMPRESSION_PROFILES`（尺寸计算与动图 WebP 判定纯函数归口 `@moelian/upload-engine/core`），按「高质母版」与「高清成品」分治：

| 策略键             | 适用场景           | 写入定位 | 像素约束（管理端只缩不放）                                 | WebP 质量 | 唯一有损执行端                  |
| ------------------ | ------------------ | -------- | ---------------------------------------------------------- | --------- | ------------------------------- |
| `workCover`        | 作品封面（裁剪）   | 高质母版 | 保留裁剪原分辨率，长边超 `4096px` 时等比兜底缩入 `4096`    | `90`      | `@moelian/upload-engine/client` |
| `workDefaultCover` | 作品默认封面生成   | 高质母版 | 固定 `1112 × 1600` 画布（`contain` 缩入 `1112 × 1600`）    | `90`      | `@moelian/upload-engine/client` |
| `tagCover`         | 标签 / 分类封面    | 高质母版 | 保留裁剪原分辨率，长边超 `4096px` 时等比兜底缩入 `4096`    | `90`      | `@moelian/upload-engine/client` |
| `adminAvatar`      | 管理端个人头像     | 高质母版 | 保留裁剪原分辨率，长边超 `4096px` 时等比兜底缩入 `4096`    | `90`      | `@moelian/upload-engine/client` |
| `novelImage`       | 小说正文插图       | 高质母版 | 保留原分辨率，长边超 `4096px` 兜底缩入；GIF/动图 WebP 放行 | `90`      | `@moelian/upload-engine/client` |
| `mangaPage`        | 漫画页与在线理图   | 高清成品 | 竖页/方图/条漫宽 `≤ 2000px`；跨页横图 `≤ 3000 × 2000`      | `86`      | `@moelian/upload-engine/client` |
| `userAvatar`       | 读者端头像（C 端） | 安全母版 | 固定 `512 × 512` 正方形（主站前端仅导无损 PNG）            | `86`      | `apps/api`（`sharp`）           |

- **按信任边界分端一次压缩**：受信任站务后台（`apps/admin`）全部图片收敛至 `@moelian/upload-engine/client` 一次压缩直传 COS，不在后台 UI 层手写 `canvas.toBlob('image/webp')`；不可信公网读者端（`apps/main`）严禁前端有损编码，由后端 `sharp` 完成安全清洗与唯一有损编码。
- **缩放与回退不变量**：管理端原图或裁剪区小于上限时保持原像素不放大；已合规静态 WebP 零重编直传，超尺寸或需切片的静态 WebP 强制解码重编；仅 `novelImage` 放行动图 WebP，单图资产与漫画页显式拒绝动图 WebP；宽长条漫先缩宽再按 `16,383px` 高度阈值决定是否按 `4,000px` 分段切片；暂存预处理（含默认封面）始终输出 WebP，其余路径仅在未缩放且无裁剪变换时允许按体积回退原图。

## 读取端分级防线、双层缓存与数据万象多档分发

图片上传继续经后端签发的 COS `PUT` 预签名直传私有桶，不经 EdgeOne；图片读取由 `ResourceUrlService`（收口 `ResourcesService.verify` 与全部业务 Mapper，按单表真源 `IMAGE_DELIVERY_STYLE_ACCESS` 执行 Tier 1 / Tier 2 业务路由）统一分派，开启 `CDN_ENABLED=true` 且 `STORAGE_DRIVER=cos` 时经纯技术签名原语 `CdnUrlSigner`（`apps/api/src/infra/storage/cdn-url-signer.ts`，配置校验真源在 `apps/api/src/infra/config/cdn-config.ts`）拼装数据万象样式分隔符 `!` 并签发读取链接：

- **Tier 1 公开引流 / SEO 缩略图（无签名稳定 URL）**：`IMAGE_DELIVERY_STYLE_ACCESS` 中标为 `'public'` 的 5 条中小样式（`cover_sm`、`cover_md`、`cover_share`、`tag_sm`、`tag_md`）仅在对象键位于 `Cover/` 前缀且通过安全路径校验时，由 `ResourceUrlService` 调用 `CdnUrlSigner.buildUnsignedStyleUrl` 生成永久稳定地址（非 `Cover/` 或含路径穿越字符一律走签名或抛错，杜绝越权放行）。边缘层叠加空查询串拦截 + Referer 拦截（允许本站与空 Referer，拦截第三方 Referer 返 `403`），依托全站不可变 `UUIDv7` 路径配置边缘缓存 30 天 + 浏览器缓存 30 天（`MaxAge: 2592000`）。
- **Tier 2 核心资产（EdgeOne `Type D` 4 小时强鉴权）**：`/Cover/*` 裸原图与 `cover_lg`、全量 `ExtractManga/*`、全量 `ExtractNovel/*`（含纯文本 `index.json` 防直读）与全量 `Avatar/*` 一律经 `CdnUrlSigner.sign` 签发路径令牌：`token = MD5(authKey + requestPath + timestamp)`，`requestPath` 包含逐段 URL 编码后的对象路径及可选 `!style` 后缀（篡改或删去 `!style` 会在边缘返回 `403`）。默认 `CDN_AUTH_TTL_SECONDS = 14400`（4 小时）与 `CDN_URL_REUSE_PERCENT = 50`（2 小时复用窗口，保底 2 小时有效）；边缘缓存 30 天（验签后按 `QueryString: off` 忽略 `token`/`t` 建键），浏览器缓存 `1 小时`（`MaxAge: 3600`）。
- **防误配与本地开发零配置**：`CDN_ENABLED=true` 且 `STORAGE_DRIVER=cos` 缺少合法 `CDN_URL_PREFIX`、`CDN_AUTH_KEY` 或窗口参数不合法时启动直接失败，绝不静默回退裸 COS 地址；`STORAGE_DRIVER=local` 保持 `/__dev/storage/` 本地开发体验不变。
- **固定样式真源（`IMAGE_DELIVERY_STYLE_ACCESS`，`apps/api/src/modules/resources/image-delivery-style.helper.ts`）**：全站固定 10 条数据万象基础处理样式（均启用 `>` 仅缩小不放大）：

| 样式名        | 数据万象规则                                             | 消费场景                                                                         | 分级与策略             |
| ------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------- |
| `cover_sm`    | `imageMogr2/thumbnail/278x400>/format/webp/quality/82`   | 作品列表、首页书架、搜索联想、用户书架/历史、排行榜、后台作品表                  | Tier 1（无签名 / 30d） |
| `cover_md`    | `imageMogr2/thumbnail/556x800>/format/webp/quality/82`   | 作品详情页主封面、站内分享海报、后台作品详情、单图封面核验                       | Tier 1（无签名 / 30d） |
| `cover_share` | `imageMogr2/thumbnail/556x800>/format/webp/quality/80`   | 公开作品详情 `shareCoverUrl`（供 `og:image` 外链社交卡片）                       | Tier 1（无签名 / 30d） |
| `tag_sm`      | `imageMogr2/thumbnail/400x300>/format/webp/quality/80`   | 移动端分类快捷入口（`thumbnailUrl`）与后台全量标签列表                           | Tier 1（无签名 / 30d） |
| `tag_md`      | `imageMogr2/thumbnail/800x600>/format/webp/quality/80`   | 分类索引主卡片（`coverUrl`）与后台标签表                                         | Tier 1（无签名 / 30d） |
| `cover_lg`    | `imageMogr2/thumbnail/1112x1600>/format/webp/quality/85` | 作品详情高清大卡与大图预览预留档                                                 | Tier 2（Type D / 1h）  |
| `avatar_sm`   | `imageMogr2/thumbnail/128x128>/format/webp/quality/80`   | 全站顶栏、侧边抽屉、会话态、后台成员表                                           | Tier 2（Type D / 1h）  |
| `avatar_lg`   | `imageMogr2/thumbnail/512x512>/format/webp/quality/82`   | 个人资料页、头像编辑与更新/核验回传                                              | Tier 2（Type D / 1h）  |
| `novel_img`   | `imageMogr2/thumbnail/2048x2048>/format/webp/quality/85` | 小说正文静态插图（按扩展名跳过 `.gif` 与 `index.json` 原样透传）                 | Tier 2（Type D / 1h）  |
| `manga_thumb` | `imageMogr2/thumbnail/320x>/format/webp/quality/78`      | 后台在线理图网格与灯箱底部缩略图条（`thumbnailUrl`）；主站正文与灯箱主图直读原图 | Tier 2（Type D / 1h）  |

- **前后端协同适配**：`@moelian/contracts/common` 的 `IMAGE_DELIVERY_STYLE_SEPARATOR`、`stripImageStyleSuffix` 与 `normalizeImageResourceKey` 统一承接 `!style` 文件名提取（`parseCosUrl`、`novel-blocks`）与稳定渲染 Key（`UserAvatar`、`MobileCategoryShortcuts`、三套漫画阅读器模板、小说插图块与跟踪器及预加载调度器）；漫画与小说阅读页经 `useChapterUrlRefresh` 提供按章隔离的单飞续签（成功 15 秒冷却、失败 2 秒短退避），手动重试先完成强制续签再按需补载，原位刷新签名链接而不销毁已加载画面或丢失当前阅读位置；管理端漫画理图卡片与灯箱虚拟缩略图条渲染 `thumbnailUrl`（`!manga_thumb`），灯箱主图保持签名原图 `url`。

## 闸门上限、续传、并发防护与垃圾回收

所有前后端上限均归口 `@moelian/contracts/common` 真源常量 `UPLOAD_LIMITS`：

| 指标                                 | 真源常量                                                                                         | 上限值                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 单输入源文件 / 单输出文件 / 单图资产 | `MAX_INPUT_FILE_BYTES` / `MAX_FILE_BYTES` / `MAX_SINGLE_ASSET_BYTES`                             | 512 MB / 50 MB / 10 MB                                            |
| 单章文件数 / 单次章数                | `MAX_FILES_PER_CHAPTER` / `MAX_CHAPTERS_PER_IMPORT`                                              | 1,000（小说含 `index.json`）/ 100                                 |
| 单批总文件数 / 总字节                | `MAX_BATCH_FILES` / `MAX_BATCH_BYTES`                                                            | 10,000 文件 / 2,147,483,647 字节                                  |
| 压缩包安全闸门                       | `MAX_ARCHIVE_NESTING_DEPTH` / `MAX_ARCHIVE_UNCOMPRESSED_BYTES` / `MAX_ARCHIVE_COMPRESSION_RATIO` | 仅单层（`1` 层，拒绝嵌套） / 2 GB / 100 倍                        |
| 图片尺寸与解码内存预算               | `MAX_IMAGE_CANVAS_EDGE` / `MAX_IMAGE_FAST_PATH_PIXELS` / `MAX_IN_FLIGHT_DECODE_PIXELS`           | 单边 `16,383px` / 快速路径 6,000 万像素 / 在途总预算 8,000 万像素 |
| 超长条漫自动切片                     | `MAX_LONG_STRIP_SLICE_HEIGHT`                                                                    | 高度超 `16,383px` 时由 CPU WASM 串行解码并按 `4,000px` 自动切片   |

- **三段直传端点与请求体上限**（`adminContract.chapters`）：
  - `initUpload`（`POST /admin/works/{workId}/chapters/uploads`，512 KB）：校验清单与新建模式标题冲突，创建 `Pending` 资源并返回 5 分钟预签名 PUT 地址；替换模式同时返回 `originalProductId` 乐观锁快照。
  - `presignUpload`（`POST /admin/works/{workId}/chapters/uploads/{resourceId}/presign`，256 KB）：为剩余文件续签 5 分钟 PUT 地址并刷新 `Pending` 资源的 `updated_at` 租期。
  - `commitUpload`（`POST /admin/works/{workId}/chapters/uploads/{resourceId}/commit`，512 KB）：核验对象存在、字节数与小说索引引用闭合后，按 `Work FOR UPDATE → Chapter FOR UPDATE` 锁序原子提交。
- **会话内续传与内存释放**：转码后的 `Blob` 仅驻留内存队列，每页 `PUT` 成功后立即释放该页 `Blob`；上传超 60 秒自动以 single-flight 合并调用 `presignUpload` 续签；同标签页暂停/重试跳过已传页，超过 30 分钟被 GC 回收则自动重建上传；`useUploadBeforeUnloadGuard` 在上传中拦截误关标签页；刷新页面不保留历史队列。
- **单章替换并发防护与定时回收**：替换提交省略 `title` 以保留并发更新后的最新标题，并校验 `originalProductId`（冲突返回 `409 UPLOAD_STATE_CONFLICT`）。所有未提交或已替换的 `Pending` 资源满 30 分钟后由 `CleanupScheduler` 按前缀自动回收。
- **资源回收归属**：资源绑定与回收统一遵循 [api.md](../agents/api.md)；当前“已替换资源降为 `Pending` 后超时清理”属于存量过渡路径，新增业务代码直接改写业务对象的资源外键，不再新增显式释放或解绑逻辑。

## COS 配置要求与验证

- **COS CORS 与 IAM**：浏览器跨域规则须放行本站源的 `PUT`、`HEAD`、`GET` 与 `Content-Type` 头；服务端凭据须具备 `ListBucket`、`HeadObject`、`GetObject`、`PutObject`、`CopyObject` 与删除对象权限；长期密钥严禁进入前端或公开配置。
- **常规验证**：`pnpm check`、`pnpm exec vitest run --project upload-engine`、`pnpm build:api && node apps/api/tests/smoke/production-boot.mjs`、`pnpm build:admin`。
- **并发锁与乐观锁 PG 17 集成测**：针对隔离测试库 `moelian_api_test` 显式配置 `API_TEST_DATABASE_URL` 运行 `pnpm exec vitest run apps/api/tests/integration/chapter-uploads.spec.ts`（见 [testing.md](../agents/testing.md)）。
