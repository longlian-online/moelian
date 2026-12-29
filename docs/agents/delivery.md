# 交付、Git、PR 与发布流程

建分支、提交代码、提 PR、同步 `sit`、整理验证结果或交接发布前读本文件。

## 分支、Linear 与工作区纪律

1. 从最新 `main` 创建工作分支，命名格式 `<type>/<简短英文说明>_<MMDD>`（`<MMDD>` 为建分支当天 4 位月日，例如 `feat/add-admin-echarts_0918`、`fix/reader-progress_0918`；禁用 `codex/` 等工具名前缀）。
2. 建分支后，将对应的 Linear Issue 状态转为「开发中」。
3. 保留用户已有未提交修改，不回滚、不覆盖，也避免顺手格式化或重构任务范围外的文件。
4. 改动工具链命令、跨包边界、数据迁移、环境变量或业务口径时，**在同一 PR 内**就地更新或删除对应文档（见 [docs.md](./docs.md)）。

## 提交规范与本地 Git 钩子

- Commit 格式：`<type>(<scope>): <中文主题>`，主题最多 50 字符。
- 允许的 `type`：`upd`、`feat`、`fix`、`docs`、`style`、`refactor`、`chore`、`revert`（Merge commit 可保留 Git 默认消息）。
- `pnpm install` 自动激活 [lefthook.yml](../../lefthook.yml)：`pre-commit` 对暂存文件并行执行 `oxfmt --check`、Oxlint/Vize（[scripts/lint-staged.mts](../../scripts/lint-staged.mts)）与 `cspell` 只读检查；`commit-msg` 通过跨平台脚本 [scripts/commit-msg.mts](../../scripts/commit-msg.mts) 校验中文 Conventional Commits 格式（统一经 `pnpm exec node` 调用，无 POSIX `sh`/`grep` 依赖）。

## PR、测试服验收与 AI 评审

- **合入规则**：`main` 仅通过 PR 合并，须通过 `Pull Request Validation / validate`；`sit` 供测试服验收，无需 PR 验证，但仅仓库管理员可直接推送。验收发现问题时回到原开发分支修复、推送更新原 PR，再重新合入 `sit` 验收。
- **PR 描述**：标题与正文统一用中文，严格遵循 [.github/pull_request_template.md](../../.github/pull_request_template.md) 的五段式结构；起草或刷新 PR 描述时调用项目 Skill [moelian-pr](../../.agents/skills/moelian-pr/SKILL.md)。
- **AI 代码评审**：PR 打开、同步提交或重新打开时，`.github/workflows/code-review.yml` 会自动触发 Open Code Review（`alibaba/open-code-review`）；仓库成员可在 PR 评论以 `/open-code-review` 或 `@open-code-review` 开头手动重跑（依赖 Actions Secrets：`OCR_LLM_URL`、`OCR_LLM_AUTH_TOKEN`、`OCR_LLM_MODEL`、`OCR_LLM_USE_ANTHROPIC`）。

## 交付验证报告标准

交付前必须对照 [testing.md](./testing.md) 执行对应检查，并在最终回复或 PR 正文中给出可核验清单：

- 列出实际执行的每项命令与真实结果（对应当前 `HEAD`）；
- 明确说明未执行或跳过的检查范围及原因，绝不将未跑项表述为已通过。

**完成标准**：当前 `HEAD` 对应的必跑检查已实测通过；未执行项已说明原因；工作区无无关改动与文档失步。

## 正式发布交接

PR 合并入 `main` 后执行正式发布时，调用项目 Skill [moelian-release](../../.agents/skills/moelian-release/SKILL.md) 并遵循 [deployment.md](../engineering/deployment.md) 的分应用前缀 Tag（`api/vX.Y.Z`、`main/vX.Y.Z`、`admin/vX.Y.Z`）与跨端串行上线顺序（先 `migrate` 迁移 → 升级 `api` 并确认 `/healthz` 与 `/readyz` → 再发布 `main` 与 `admin`）。凡发版 PR 递增 `apps/main/package.json#version`，须同步更新 [apps/main/CHANGELOG.md](../../apps/main/CHANGELOG.md)（由 `pnpm check` 与 `release.yml` 双重门禁校验）；推送 `main/vX.Y.Z` 后 CI 在双镜像推送完成时自动发布对应 GitHub Release。常用站务与监控平台地址见 [environments.md](../engineering/environments.md)。
