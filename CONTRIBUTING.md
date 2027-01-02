# 贡献指南

感谢你对 Moelian 的贡献。

## 开始开发

1. **准备前置环境**：
   - **最小必选**（仅改前端、跑 `pnpm run check` 与常规 `pnpm test` 无需 Docker）：Git、**Node.js 26.15.1**（见 `.node-version`，`engines.node` 要求 `>=26.0.0`）和 **pnpm 12.31.0**（见 `package.json#packageManager`，pnpm 12 会自动按该字段拉取并切换至锁定版本）。仓库根目录已通过 `.gitattributes` 锁定 LF 换行；Windows 克隆前建议开启系统「开发者模式」并配置 `git config --global core.symlinks true` 以保留 `CLAUDE.md` 软链。
   - **按需可选**（本地运行后端 API、数据库或 `pnpm test:integration` 时需要）：macOS 推荐 OrbStack（`brew install --cask orbstack`），Linux 使用 Docker Engine + Compose 插件，Windows 使用 Docker Desktop（WSL2 后端）。
2. **安装依赖与自检**：执行 `pnpm install`（安装完成后会通过根目录 `prepare` 自动激活 Lefthook Git 钩子并准备前端生成类型，打开 VS Code 或运行 `pnpm run check` 可直接零报错使用）；可运行 `pnpm dev doctor` 核对 Node / pnpm 版本、容器与端口状态。
3. **零配置启动本地全栈**：运行 `pnpm dev --api --admin`（或直接运行 `pnpm dev` 交互式两步选择应用与自动发现的环境；默认 `-e mock` 忽略所有 `.env*`，自动拉起本地 PostgreSQL 18、同步迁移、空库灌入样板数据与内置账号 `moelian_admin / Moelian.Dev2026`，并启用 `.local/storage/` 本地磁盘对象存储；OrbStack 下自动挂载绿锁 `https://*.moelian.orb.local`，Linux / Windows 等非 OrbStack 环境自动降级至 `http://localhost:5173`）。首次拉取镜像受网络影响时，可在容器引擎中配置镜像源/代理，或跳至第 4 步改用纯前端直连远端 API。
4. **使用自定义或远端环境**：按 `.env.example` 创建根目录 `.env`（`-e env`）或按 `.env.sit.example` 创建任意 `.env.<name>.local`（如 `.env.sit.local` / `.env.pre.local` / `.env.uat.local`，`pnpm dev` 启动时自动扫描发现）：带 `--api` 时本地后端直连对应库与存储，不带 `--api` 时纯前端免 Docker 经同源 `/api` 代理直连远端 API。
5. **数据库与集成测试命令**：支持 `pnpm run db:up`、`pnpm run db:down`、`pnpm run db:plan`、`pnpm run db:migrate`、`pnpm run db:status`、`pnpm run db:verify`、`pnpm run db:seed`、`pnpm run db:reset` 与 `pnpm test:integration`；执行 `pnpm dev --help` 或 `pnpm dev doctor` 可查看编排器选项与本机环境状态。

请勿提交 `.env`、真实凭据、数据库导出文件、用户数据或运行日志。

## 提交前检查

根据改动范围运行：

```bash
pnpm run check
pnpm test
```

`pnpm run check` 会依次执行 `fmt:check`（Oxfmt）、`spell`（CSpell）、`lint`（Oxlint + Vize）、`typecheck`（TS 6 `vue-tsc` + TS 7 原生 `tsc`）和 `knip`（Knip 死代码与依赖检查）。格式调整可使用 `pnpm run fmt`；Lint 告警请手动修复，避免盲跑 `oxlint --fix`。

涉及构建、配置、依赖或服务端运行时的改动，还应按影响范围运行对应生产构建：

```bash
pnpm build:api
pnpm build:admin
pnpm build:main
```

## Git 钩子与提交规范

- Git commit message 和 Pull Request 标题、描述必须使用中文。
- 提交格式为 `<type>(<scope>): <中文主题>`，主题不超过 50 个字符；详细规则见 [交付流程](docs/agents/delivery.md)。
- `pnpm install` 会自动通过 [lefthook.yml](lefthook.yml) 激活本地 Git 钩子，无需手动配置：
  - `pre-commit`：对暂存文件并行执行 `oxfmt --check`、Oxlint/Vize（`scripts/lint-staged.mts`）与 `cspell` 只读检查，不修改工作区未暂存改动。
  - `commit-msg`：通过跨平台脚本 [scripts/commit-msg.mts](scripts/commit-msg.mts) 校验中文 Conventional Commits 格式（无 POSIX `sh`/`grep` 依赖）。
  - 若此前本地仓库手动设置过 `core.hooksPath = .githooks`，执行 `pnpm install` 会自动清理并切换至 Lefthook；其他自定义 `core.hooksPath` 会原样保留。
- 保持改动聚焦，避免夹带无关格式化或重构。
- 新增或修复业务逻辑时，尽量补充对应测试。
- Pull Request 请按 [.github/pull_request_template.md](.github/pull_request_template.md) 的五段式结构说明改动内容、验证方式、未执行检查及审阅重点（使用 AI 编码助手时可直接调用仓库内置的 `moelian-pr` 技能起草预览并在确认后更新 PR）。
- 不要在 Issue、Pull Request 或日志中粘贴密码、token、密钥或用户隐私数据。

## 分支与发布

从最新的 `main` 创建 `feat/<简短英文说明>_<MMDD>` 或 `fix/<简短英文说明>_<MMDD>` 分支，例如 `feat/add-admin-echarts_0918`（9 月 18 日创建）。创建后将对应的 Linear Issue 转为「开发中」，再开始开发。改动在 `sit` 验收，并向 `main` 提交 PR。有对应 Linear Issue 时，建议在 PR 描述里附上链接或编号。测试服验收、迭代与发布步骤见 [交付流程](docs/agents/delivery.md) 与 [部署与 CI/CD 架构](docs/engineering/deployment.md)。

## 分支权限

- `main` 只能通过 Pull Request 合并，不能直接 push；合并前必须通过 `Pull Request Validation / validate`。
- `sit` 不要求 Pull Request 验证，但仅仓库管理员可以直接 push。

这些限制需要由仓库管理员在 GitHub 的 Branch protection rules 中配置。

## 安全问题

请不要在公开 Issue 中披露可利用的安全问题或真实凭据。发现安全问题时，请先通过仓库维护者提供的私下渠道联系处理。
