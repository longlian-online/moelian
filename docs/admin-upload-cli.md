# 管理端上传 CLI

CLI 给能够运行本地终端的 AI 或管理员使用。图片与文档在本机处理后直传 COS，不经过模型上下文；阅读端与网页上传共用协议。

## 安装和登录

使用项目配置的 Node.js 与 pnpm，先执行 `pnpm install`。CLI 的 WebP 编码使用 sharp，只在本地命令加载，不进入浏览器包。

```bash
pnpm cli help
pnpm cli login --server https://你的站点 --username 管理员账号 --password-stdin
```

登录必须由安全输入程序或密码管理器通过管道传入密码；直接交互式 TTY 输入会被拒绝。AI 调用时应由用户通过安全方式提供 stdin，避免将密码写入命令参数、历史记录、日志或仓库文件。

仅支持管理员。服务地址必须为 HTTPS 根地址；本机开发可用 `http://127.0.0.1:3000` 或 localhost。默认凭据保存在 `~/.config/moelian/credentials.json`，文件权限为 `0600`，目录首次创建为 `0700`。可以通过 `--config /绝对路径/credentials.json` 或 `MOELIAN_CLI_CONFIG` 为不同站点保存独立凭据；不能把已登录站点的 Cookie 发送给其他地址。

```bash
pnpm cli status
pnpm cli works --page 1 --limit 100
pnpm cli chapters --work-id 12 --page 1 --limit 100
pnpm cli logout
```

列表返回当前页及总数，需要时继续增加 `--page`。凭据到期后重新登录。退出会尝试调用服务端退出接口，并始终删除本地凭据。

## 漫画预览与上传

```bash
pnpm cli preview --type manga --work-id 12 --input ./第一章.zip --title 第一章 --output ./prepared/chapter-1
pnpm cli preview --type manga --work-id 12 --input ./第一章图片目录 --title 第一章 --output ./prepared/chapter-1-folder
```

支持 ZIP、图片目录或重复 `--input` 指定多个图片文件；本期不支持 RAR/7z。目录递归读取，跳过隐藏文件和符号链接。

图片按文件名自然排序，逐张转换为 WebP，质量固定 90，保持原始分辨率（按 EXIF 方向校正），目标名为 `000001.webp` 起的连续序号。输出目录必须不存在，防止覆盖已有任务。

预览只写入本地准备目录，不创建线上章节。成功后返回清单路径、章节标题、图片数量和总体积。上传前可查看输出图片，检查文字与线条。

```bash
pnpm cli upload --manifest ./prepared/chapter-1/manifest.json
```

## 小说批量章节

```bash
pnpm cli preview --type novel --work-id 25 --input ./第二章.docx --input ./第三章.docx --output ./prepared/novel-import
pnpm cli preview --type novel --work-id 25 --input ./小说章节目录 --output ./prepared/novel-folder
pnpm cli upload --manifest ./prepared/novel-import/manifest.json
```

如果个别 DOCX 解析失败，结果保留成功章节的清单并返回失败文件列表（退出码 5）；可以先上传成功清单，再修复失败文件并重新 preview 到新目录。

同一作品下，每个 DOCX 创建一个章节。标题默认使用去掉扩展名的文件名，按文件名自然排序。正文转换为 `index.json`，插图保持原格式，单独上传，无需 ZIP 打包和云端解压。

## 修改清单

首次上传前，可以编辑准备目录内的 `manifest.json`：

- 修改 `chapters[].title` 调整标题，或调整 `chapters` 数组顺序决定新章节顺序。
- 漫画可调整 `files` 数组顺序；上传时依照数组顺序重新生成连续目标名，原始文件路径无需改名。
- 指定 `chapters[].chapterId` 可以替换当前作品已有章节的内容，保留该章节当前标题；新资源全部确认成功前保留旧内容。
- 不要修改 `requestId`、`clientId`、文件的 `path`、`size` 或 `sha256`。小说图片的 `name` 必须保持与 `index.json` 引用一致。

上传前会重新校验文件大小和 SHA-256，防止准备文件意外变化。路径必须位于准备目录内。清单一旦创建线上批次就不可修改；需要调整时，先通过管理接口 `POST /api/admin/upload-batches/cancel`（传入原 `workId` 和 `requestId`）取消未完成批次，再重新 preview 到新目录；已经确认的章节保留。

当前服务端单批次最多 100 个章节、10000 个文件、2 GB；单文件最多 50 MB。单章节最多1000个输出文件（小说含索引），超大任务应分批处理。

## 失败重试与恢复

```bash
pnpm cli upload --manifest ./prepared/chapter-1/manifest.json
```

再次执行同一命令即可恢复。`upload-state.json` 只保存批次编号、站点、清单指纹及已完成章节编号，不保存签名地址或 Cookie。丢失创建响应时通过稳定的 `requestId` 重试，服务端不会重复创建批次。

已上传文件经服务端确认后跳过，只传缺失文件。短暂错误最多尝试 3 次；签名过期会重新查询批次获取新地址。某个章节失败不影响其他章节继续处理，返回逐章节成功/失败结果。全部文件经后端完整性校验才完成章节关联。

中断进程后保留准备目录和状态文件。过期批次不可继续，需要重新 preview 到新目录。不要手工删除恢复状态来尝试修改已创建的批次。

## 一键全部发布

```bash
pnpm cli publish-all --work-id 12
```

仅发布指定作品下全部资源已就绪的未发布章节，不受分页影响。上传命令不会自动发布。

## AI 输出约定

stdout 始终为 JSON；处理进度逐行 JSON 写入 stderr。为获取纯 JSON，AI 可直接运行 `node scripts/moelian-cli/index.mjs ...`，避免 pnpm 的脚本提示文字。

- 退出码 `0`：成功。
- 退出码 `1`：业务请求或本地处理失败。
- 退出码 `2`：参数、清单或输入错误。
- 退出码 `3`：未登录、会话过期或无权限。
- 退出码 `4`：网络或 HTTP 请求失败。
- 退出码 `5`：部分章节未完成；保留目录后用相同命令重试。

不要将凭据文件、准备目录、DOCX 原文或上传数据提交到 Git。本期不提供 MCP 服务；后续可以复用此目录中的解析、API 和上传模块封装本地 MCP。
