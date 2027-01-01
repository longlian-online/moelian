---
name: moelian-release
description: 当用户要求在 PR 合并后发布 Moelian、打分应用版本 tag、发布主站 GitHub Release、检查发布结果或重试部署时使用。仅提交代码、推送功能分支或同步测试分支时不触发发布。
---

# Moelian 发布

用户在 PR 合并后说“发布”即授权为目标提交创建并推送对应的分应用版本 tag、跟进镜像构建，并在 `main/v*` 构建成功后发布对应 GitHub Release，无需重复请求发布许可。编写此 Skill、讨论发布流程或合并 PR 不代表立即发布授权。目标应用或版本无法确定时，先完成只读检查，再询问缺少的信息。

## 仓库的实际发布方式

每次执行先重读目标提交中的 [docs/engineering/deployment.md](../../../docs/engineering/deployment.md)、`.github/workflows/release.yml`、`.github/workflows/deploy-{api,main,admin}.yml` 与 `apps/{api,main,admin}/Dockerfile`；若配置改变，以核验后的配置为准。

- 采用**分应用前缀 Tag**：`api/vX.Y.Z`、`main/vX.Y.Z`、`admin/vX.Y.Z`，统一由 `.github/workflows/release.yml` 接管（校验 SemVer 格式、目标提交属于 `origin/main`、且与 `apps/<app>/package.json#version` 一致；仅同步构建产物，不同步 Git 代码或标签至 CNB）。
- `api/vX.Y.Z`：并发构建并推送 `api`（`runtime`）与 `migrate` 双镜像至 `ghcr.io/longlian-online/moelian/{api,migrate}` 与 `docker.cnb.cool/longlian.online/moelian/{api,migrate}`；稳定版产生 `X.Y.Z`、`X.Y`、`latest`、`sha-*` 标签，预发布版不更新 `latest`。
- `main/vX.Y.Z`：构建主站容器镜像并推送至 `ghcr.io/longlian-online/moelian/main` 与 `docker.cnb.cool/longlian.online/moelian/main`（标签规则同上）；作为唯一面向普通读者的用户端，双镜像构建成功后按 [github-release.md](github-release.md) 发布 GitHub Release。
- `admin/vX.Y.Z`：构建管理端容器镜像（Caddy 2 Alpine 托管 Vite SPA）并推送至 `ghcr.io/longlian-online/moelian/admin` 与 `docker.cnb.cool/longlian.online/moelian/admin`（标签规则同上）。
- 正式发布 CI 依赖 `GITHUB_TOKEN` 与 `CNB_TOKEN`；配置 `DEPLOY_REPO` 与 `DEPLOY_TRIGGER_TOKEN` 后，镜像推送完成会自动经 `.github/workflows/_notify-deploy.yml` 触发外部部署仓库的 `prod` 审批流（`moelian-api` / `moelian-main` / `moelian-admin`）。仅检查配置或报错状态，不读取、打印或复制密钥。

## 确认提交、应用与版本

1. 检查当前分支、工作区与远端，保留未提交修改。通过 fetch 更新远端分支和 tag，并用 `git ls-remote --tags origin` 核对远端标签；发现本地同名 tag 指向不同提交时停止。
2. 确认目标应用（`api` / `main` / `admin`）与目标提交 SHA；正式发布 tag 只指向经 PR 合并入 `main` 的提交。
3. 核对既有正式 `<app>/vX.Y.Z` tag 与 `apps/<app>/package.json#version`：
   - 版本须为未占用且高于该应用现有正式版的有效 SemVer；
   - 若版本未递增或缺失，先告知用户并按约定准备版本更新 PR。
4. tag 已存在时读取其 peeled commit：指向同一目标且此前已发布时报告现状；指向不同提交时停止，保留原已发布 tag。

**完成标准**：目标应用、版本号、完整目标 SHA 与远端 tag 状态全部核实无冲突。

## 跨端上线顺序与推送 Tag

1. 核查目标提交的 `Pull Request Validation` 结果（`pnpm check`、`pnpm test`、`pnpm build:{api,admin,main}` 及 `apps/api` 启动烟测）；存在失败时先处理。
2. **涉及数据库迁移或 `packages/contracts` 跨端接口契约变更时，串行发布**：
   - 先推送 `api/vX.Y.Z` → 等待 `release.yml` 完成镜像推送并触发部署审批 → 审批通过后确认 `migrate` 与 `moelian-api` 上线且 `/healthz` 与 `/readyz` 正常；
   - 再推送 `main/vX.Y.Z` 与 `admin/vX.Y.Z`。
3. 推送前在进度消息明确应用、版本、完整目标 SHA 与影响范围（是否更新镜像 `latest`，以及 `main/v*` 是否更新 GitHub 主页 `Latest` Release）。
4. 再次核对远端 `main` 未偏移后，创建并仅推送该 annotated tag：

   ```bash
   git tag -a "$release_tag" "$release_sha" -m "发布 $release_tag"
   git push origin "refs/tags/$release_tag"
   ```

5. 本次操作范围限于推送目标 tag、跟进构建与按分支规则为 `main/v*` 发布 GitHub Release；除非用户另有明确要求，不为 `api/v*` 或 `admin/v*` 创建 Release，也不操作 PR 合并、生产数据库或集群重启。

## 跟进结果与失败处理

1. 使用当前环境可用的 GitHub 工具（如 GitHub CLI、GitHub MCP 或 API）查找该 tag 与 SHA 对应的 `release.yml` run，回报关键阶段进度，避免高频轮询。
2. 按应用收尾：
   - `api`：确认 `api` 与 `migrate` 均完成 GHCR + CNB 双推及外部部署触发状态；尚未在部署仓库审批上线时明确报告「镜像已发布，正式服审批与迁移上线尚未验证」。
   - `main`：确认 `main` 镜像完成 GHCR + CNB 双推及外部部署触发状态后，**读取并执行 [github-release.md](github-release.md)** 发布主站 GitHub Release。
   - `admin`：确认 `admin` 镜像完成 GHCR + CNB 双推及外部部署触发状态；尚未在部署仓库审批上线时明确报告「镜像已发布，正式服审批与上线尚未验证」。
3. 构建失败时读取失败日志定位阶段。临时网络/runner 故障可重跑原 run 一次；代码问题或缺少 secret 时停止并报告，保留已推送 tag。
