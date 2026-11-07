# 管理端上传与发布优化实施计划

> 执行：按照测试先行方式逐项实现，独立模块可交由子代理实现，集成后统一评审验证。

**目标：** 完成 Linear P-MOE-5（MOE-12 至 MOE-17）。
**架构：** 浏览器 Worker / 本地 CLI 解析文件并转换图片，直传 COS。数据库保存上传批次及清单；全部文件校验后事务关联原有 ExtractManga / ExtractNovel 资源，不修改阅读端。
**技术：** Nuxt 4、Vue 3、Prisma/PostgreSQL、COS、JSZip、mammoth、浏览器 Canvas；CLI 图片转换优先通过现有系统能力评估，必要时引入 sharp。
**规格：** 本聊天确认的六项 Issue，Linear Project「管理端上传与发布优化」。

## 全局约束

- feat/admin-upload 基于 origin/main 9ea051e，不操作生产数据库、不推送或发布。
- WebP 质量 90，原始尺寸；小说插图原格式；网页只接受图片、DOCX 和文件夹，CLI 兼容 ZIP，RAR/7z 暂不支持。
- 不修改阅读端代码或排序；漫画产物仅含六位序号 WebP，小说产物为 index.json 与图片。
- 统一响应 { code, message, data }；所有管理接口 requireUserSession 且仅 SuperAdmin。
- 幂等批次、有限重试、恢复、服务端完整性校验；原内容直到成功切换后保留。

## 共享接口（客户端与 CLI 均按此实现）

POST /api/admin/upload-batches
请求：{requestId:string,workId:number, contentType:'Manga'|'Novel', chapters:Array<{clientId:string,title:string,chapterId?:number,files:Array<{name:string,size:number}>}>}
响应：{id:string}。clientId 是导入时生成并持久化的稳定标识；chapters 数组决定编号顺序。漫画名 000001.webp 起，小说 index.json / placeholder_1.png 等安全文件名。

GET /api/admin/upload-batches/:id
响应：{id:string,status:'Pending'|'Completed'|'Expired',chapters:Array<{clientId:string,title:string,chapterId:number|null,files:Array<{name:string,size:number,uploaded:boolean,url:string|null}>}>}
url 是 Pending 且缺失文件的短期 PUT 签名；Completed 不提供 PUT 地址。未过期状态查询刷新上传租期。

POST /api/admin/upload-batches/:id/chapters/:clientId/complete
空 body；响应 {chapterId:number}。仅该章节全部对象大小核对通过才完成；首次完成按预留编号创建章节，重复调用返回同一章节。缺失文件返回业务错误。

POST /api/admin/work/:id/publish-all
空 body；响应 {published:number,skipped:number}。当前作品全量，不受列表分页影响。

## Task 1：上传批次后端（MOE-12）

文件：shared/dto/admin/upload.ts；prisma/schema.prisma 与新 migration；server/repository/upload.ts；server/service/upload.ts；server/api/admin/upload-batches/**；server/service/cos.ts 与资源清理。
- [x] 先写 DTO / service 回归测试，运行失败；覆盖缺失文件、跨用户访问、过期、重复完成、类型不符。
- [x] 新建批次、章节清单模型，批次归属上传用户；批次创建时锁定作品行，预留章节编号并检查标题。
- [x] 实现分章节确认：锁定作品与批次行，复核状态、作品及章节软删除，创建或替换产物资源；仅成功时替换关联。
- [x] COS 目录查询和删除支持分页，前缀带 / 避免误匹配；清理使用状态抢占和上传租期，避开已提交产物。
- [x] 运行相关测试、生成 Prisma 客户端、静态检查。

## Task 2：漫画与小说网页（MOE-13/14/15）

文件：workers/chapter-upload.worker.ts；shared/types/upload-worker.ts；utils/upload/**；composables/useChapterImport.ts；components/admin/ChapterImportPanel.vue；pages/admin/chapter/[id]/upload-chapter.vue。
- [x] 先为自然排序、目标命名、输入校验、恢复匹配编写失败测试。
- [x] Worker 解 ZIP、WebP 0.9、DOCX 正文及插图转换，顺序处理控制内存，及时释放 bitmap。
- [x] 预览可排序、改标题、删除，目录拖拽递归；转换 / 上传进度、取消、有限重试、批次恢复。
- [x] 小说每 DOCX 一个章节；以稳定 clientId、文件大小及确定性转换匹配恢复；不在 localStorage 保存签名 URL。
- [x] 页面刷新直接获取作品信息，不依赖仅在前页填充的 store；重用 Vuetify。
- [x] 相关测试、静态检查和 UI 验证。

## Task 3：全部发布（MOE-16）

文件：server/repository/chapter.ts；server/service/chapter.ts；server/api/admin/work/[id]/publish-all.post.ts；pages/admin/chapter/[id]/index.vue；相关 tests。
- [x] 行为测试先失败，覆盖漫画 / 新旧小说就绪、软删除、作品范围和重复发布。
- [x] 数据库事务统计并 updateMany；管理页按钮、确认、禁用重复提交、刷新及反馈。

## Task 4：AI CLI（MOE-17）

文件：scripts/moelian-cli/**；package.json；docs/admin-upload-cli.md；tests/unit/cli/**。
- [x] 登录 Cookie 安全保存到本机 0600 文件；退出、状态、作品与章节列表；默认拒绝非 localhost HTTP。
- [x] 漫画 ZIP/目录转 WebP 90，小说 DOCX 转 JSON 与图片；preview 生成固定清单，upload 使用预览结果。
- [x] 同一接口创建 / 恢复批次、检查文件、重试、逐章节确认；publish-all 显式操作。
- [x] JSON stdout、无签名地址/凭据日志、明确退出码；测试参数、重试、预览、恢复、凭据处理。

## 集成与交付

- [x] 全部测试 pnpm test、pnpm static-check、pnpm build。
- [x] 检查 git diff，阅读端无修改；不运行生产迁移。
- [x] 检查上传错误、空数据、刷新、导航和窄屏；缺少真实 COS 时明确报告未实测范围。
- [x] 记录新增依赖理由、迁移步骤与运维注意事项。


## 实施记录

- 直接在当前目录创建 feat/admin-upload，基于用户指定最新 origin/main（9ea051e），未修改 sit/main。
- 新增请求 requestId 实现批次创建响应丢失后的幂等恢复。
- 新增 POST /api/admin/upload-batches/cancel，放弃恢复时释放未完成章节标题预留；已完成章节保留。
- 单章节最多1000个输出文件，保持原读取接口单页限制；总大小不超过 PostgreSQL Int 上限2147483647字节。
- 移动端管理侧栏收窄为图标栏，顶栏标签允许缩小，避免挤压上传区。
- 新增 sharp 0.34.5，仅 CLI 动态加载编码 WebP，不进入浏览器包。
- 真实 COS 读写及正式环境迁移未执行；使用独立本机 PostgreSQL 验证事务，浏览器用本机测试账号验证解析和预览。

- 最终评审修复：恢复小说时允许原始集合包含已移除文档；签名仅写 UploadStaging，确认时复制到每次尝试独立的正式目录并复核；失败产物通过 Disabled Resource 回收。

- 旧章节替换弹窗也复用新导入面板，恢复记录携带chapterId、按章节隔离存储；替换内容保留当前章节标题，避免覆盖并发元信息。

## 最终验证（2026-11-07）

- Node.js 20.19.5 / pnpm 10.33.0。Prisma schema validate、pnpm static-check、pnpm test、pnpm build 均通过。
- 常规测试243项通过；默认跳过的8项PostgreSQL集成在独立本机一次性测试库中全部通过。新迁移SQL已在该库验证。
- 实际构建页面已验证漫画ZIP解压/WebP90/自然与手动排序、多DOCX含插图解析、全部发布、刷新入口、390px窄屏及旧章节替换弹窗。
- CLI连接本机测试服务验证登录、状态、作品/章节查询、全部发布；批次创建幂等、取消及状态查询通过。未向真实COS写入文件。
- 评审发现的恢复子集、旧签名覆盖正式目录、清理抢占竞态及替换标题校验问题已修复并复核。
- 功能分支保留供审阅；真实COS联调和正式迁移未执行。
