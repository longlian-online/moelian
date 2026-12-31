# `@moelian/upload-engine`

服务于 Moelian 漫画与小说上传的跨端专用深模块：负责本地媒体体检分章、Web Worker 压缩/切片与小说解析、浏览器预签名直传队列，以及服务端对象存储一致性编排。

## 子入口速查

| 子入口                                   | 面向运行时            | 核心职责                                                                    |
| ---------------------------------------- | --------------------- | --------------------------------------------------------------------------- |
| `@moelian/upload-engine/core`            | 同构（ES2024）        | 魔数检测、尺寸探测、缩放目标计算、存储键规范与 `index.json` 校验            |
| `@moelian/upload-engine/client`          | 浏览器主线程 + Worker | 薄组合根 `createUploadEngine`、多章直传队列、像素池与单图/理图工作流        |
| `@moelian/upload-engine/client/importer` | 浏览器（弹窗懒加载）  | 本地文件/ZIP 体检、中日编码识别、TXT 分章与双格式冲突裁决                   |
| `@moelian/upload-engine/server`          | Node 服务端           | 十原语端口 `ObjectStoragePort` 与对象存储编排器 `UploadStorageOrchestrator` |

## 详细文档（单一真源）

- **包内架构、单向 DAG、端到端控制流与改动红线**：[docs/agents/upload-engine.md](../../docs/agents/upload-engine.md)
- **全站四大上传业务流、压缩档位、CDN 样式、限额与 COS 运维**：[docs/engineering/upload-and-storage.md](../../docs/engineering/upload-and-storage.md)

## 本地验证

```bash
pnpm -F @moelian/upload-engine typecheck
pnpm -F @moelian/upload-engine test
```
