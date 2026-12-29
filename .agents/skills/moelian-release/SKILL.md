---
name: moelian-release
description: 当用户要求准备 Moelian 发版 PR、更新主站 CHANGELOG、在 PR 合并后打分应用版本 tag、检查发布结果或重试部署时使用。仅提交代码、推送功能分支或同步测试分支时不触发发布。
---

# Moelian 发布

用户在 PR 合并后说“发布”即授权为目标提交创建并推送对应的分应用版本 tag、跟进构建与部署结果，无需重复请求发布许可。编写此 Skill、讨论发布流程或合并 PR 不代表立即发布授权。目标应用或版本无法确定时，先完成只读检查，再询问缺少的信息。

## 仓库的实际发布方式

每次执行先重读目标提交中的 [docs/engineering/deployment.md](../../../docs/engineering/deployment.md)、`.github/workflows/release.yml`、`.github/workflows/deploy-{api,main,admin}.yml` 与 `apps/{api,main,admin}/Dockerfile`；若配置改变，以核验后的配置为准。

- 采用**分应用前缀 Tag**：`api/vX.Y.Z`、`main/vX.Y.Z`、`admin/vX.Y.Z`，统一由 `.github/workflows/release.yml` 接管（先校验 SemVer 格式、目标提交属于 `origin/main`、且与 `apps/<app>/package.json#version` 一致；`main/v*` 额外校验 [apps/main/CHANGELOG.md](../../../apps/main/CHANGELOG.md) 顶部版本节合规；只同步构建产物，不同步 Git 代码或标签至 CNB）。
- `api/vX.Y.Z`：并发构建并推送 `api`（`runtime`）与 `migrate` 双镜像至 `ghcr.io/longlian-online/moelian/{api,migrate}` 与 `docker.cnb.cool/longlian.online/moelian/{api,migrate}`；稳定版产生 `X.Y.Z`、`X.Y`、`latest`、`sha-*` 标签，预发布版不更新 `latest`；工作流只推镜像，不创建 GitHub Release，也不直接操作部署。
- `main/vX.Y.Z`：基于 `apps/main/Dockerfile` 构建主站容器镜像并推送至 `ghcr.io/longlian-online/moelian/main` 与 `docker.cnb.cool/longlian.online/moelian/main`（稳定版产生 `X.Y.Z`、`X.Y`、`latest`、`sha-*` 标签，预发布版不更新 `latest`）；双镜像全部推送成功后，由 `publish-main-release` 任务自动抽取 [apps/main/CHANGELOG.md](../../../apps/main/CHANGELOG.md) 对应版本节并拼上 `Full Changelog` 对比链接，直接发布标题为 `main/vX.Y.Z` 的 GitHub Release（稳定版自动标 `Latest`，预发布版标 `Pre-release` 且不更新 `Latest`）。
- `admin/vX.Y.Z`：基于 `apps/admin/Dockerfile`（Caddy 2 Alpine 托管 Vite SPA）构建管理端容器镜像并推送至 `ghcr.io/longlian-online/moelian/admin` 与 `docker.cnb.cool/longlian.online/moelian/admin`（稳定版产生 `X.Y.Z`、`X.Y`、`latest`、`sha-*` 标签，预发布版不更新 `latest`）；不创建 GitHub Release。
- 正式发布 CI 依赖 `GITHUB_TOKEN` 与 `CNB_TOKEN`。只检查配置或报错状态，不读取、打印或复制密钥。

## 准备发版 PR 与主站 CHANGELOG（若版本尚未递增）

当目标应用对应的 `apps/<app>/package.json#version` 尚未递增时，先从最新 `main` 准备发版 PR（例如 `chore(release): 更新 ...`）：

1. 递增目标应用的 `apps/<app>/package.json#version`（须高于该应用既有正式版本且符合 SemVer）。
2. **凡本次发版包含 `main`，必须同步在 [apps/main/CHANGELOG.md](../../../apps/main/CHANGELOG.md) 顶部补充对应版本节**（受 `pnpm check` 与 `release.yml` 双重硬门禁约束）：
   - 运行采集脚本获取确定性区间素材（避免手工翻日志遗漏 PR 或编错 SHA）：

     ```bash
     pnpm changelog:context -- --with-pr
     ```

   - 按**普通读者可感知**的口径筛选变更，翻译成平实中文人话：
     - **收录**：`apps/main` 的功能新增、视觉/交互/性能/无障碍/SEO 改进与问题修复；以及同一发版区间内随 `apps/api` 上线且读者能直接感受到的体验优化（如登录/验证码/搜索/图片加载提速或稳定性修复）。
     - **过滤**：纯 `apps/admin` 后台变更、纯工程重构/CI/测试/文档改动、`chore(release)` 发版提交，以及不宜公开的内部风控与安全实现细节。
   - 严格遵循 Changesets 分节结构（[scripts/main-changelog.mts](../../../scripts/main-changelog.mts) 机审规则）：
     - 文件首行固定 `# @moelian/main`；
     - 最新版本节放在顶部，使用二级标题 `## X.Y.Z`（**不带 `v` 前缀**）；
     - 仅使用三级分组 `### Major Changes`、`### Minor Changes`、`### Patch Changes`（只输出有条目的分组，禁止空分组、重复分组或孤立文本）；
     - 每条以 `- [#PR](https://github.com/longlian-online/moelian/pull/PR) \`shortSha\` - <面向读者的中文描述>` 书写（无关联 PR 的单提交可省略 PR 链接仅保留短 SHA）。
3. 提交 PR 前执行 `pnpm changelog:check` 与 `pnpm check`，确认校验通过并交由用户审阅合并。

## 确认提交、应用与版本（打 Tag 前）

1. 查看当前分支、工作区和远端。保留未提交修改；不为发布强制切换分支、重置或 stash。通过 fetch 更新远端分支和 tag 信息；优先用 `git ls-remote --tags origin` 对照远端标签，发现本地同名 tag 指向不同时停止，不覆盖。
2. 确认本次发布涉及哪些应用（`api` / `main` / `admin`）与目标提交 SHA。`main` 只能通过 PR 更新，不能在功能分支打正式发布 tag 代替主干发布。
3. 核对目标应用对应的既有正式 `<app>/vX.Y.Z` tag、`apps/<app>/package.json#version`（以及 `main` 对应的 [apps/main/CHANGELOG.md](../../../apps/main/CHANGELOG.md) 顶部版本节）：
   - 版本须为未占用且高于该应用现有正式版的有效 SemVer；
   - 若版本未递增或 `main` 缺失对应变更日志，先走上方「准备发版 PR」流程，不硬推必败的 tag。
4. tag 已存在时读取其 peeled commit：若是同一目标且此前已发布，报告现状避免重复发布；若指向不同提交，停止，绝不移动或删除已发布 tag。

## 跨端上线顺序与推送 Tag

- 检查目标提交的 `Pull Request Validation` 结果（`pnpm check` 含 `changelog:check`、`pnpm test`、`pnpm build:{api,admin,main}` 及 `apps/api` 启动烟测）。失败先处理，不带失败结果发布。
- **涉及数据库迁移或 `packages/contracts` 跨端接口契约变更时，必须串行发布**：
  1. 先推送 `api/vX.Y.Z` → 等待 `release.yml` 成功 → 通知运维在 K8s 执行 `migrate` 镜像并升级 `moelian-api`、确认 `/healthz` 与 `/readyz` 正常；
  2. 再推送 `main/vX.Y.Z` 与 `admin/vX.Y.Z`，避免前端抢先上线调用旧后端接口。
- 推送前在进度消息明确应用、版本、完整目标 SHA 与影响范围（如是否更新镜像 `latest`、以及 `main/v*` 是否会自动更新 GitHub 主页 `Latest` Release）。
- 使用目标 SHA 创建中文说明的 annotated tag，只推送这个 tag：

  ```bash
  git tag -a "$release_tag" "$release_sha" -m "发布 $release_tag"
  git push origin "refs/tags/$release_tag"
  ```

- 创建 tag 前再核对远端目标分支，若发生变化不悄悄更换 SHA；不手动重复创建 GitHub Release（`main/v*` 由 `release.yml` 自动发布，`api/v*` 与 `admin/v*` 不建 Release），也不顺手合并 PR、操作生产数据库或重启集群（用户另有明确要求除外）。

## 跟进结果与失败处理

1. 通过 `gh` 查找该 tag 和 SHA 对应的 `release.yml` run，持续回报有意义的进度，避免高频轮询。
2. `api` 发布确认 `api` 与 `migrate` 双镜像均完成 GHCR + CNB 双推；若未执行 K8s 升级，明确报告「镜像已发布，K8s 集群更新与迁移尚未验证」。
3. `main` 发布确认 `release-main`（GHCR + CNB 双推）与 `publish-main-release`（GitHub Release 自动发布）均成功，向用户汇报 Release 链接；若未执行集群升级，明确报告「镜像与 GitHub Release 已发布，线上部署尚未验证」。
4. `admin` 发布确认 `admin` 镜像已完成 GHCR + CNB 双推；若未执行集群升级，明确报告「镜像已发布，线上部署尚未验证」。
5. 失败时读取失败日志定位阶段。临时网络/runner 故障可重跑原 run 一次（`publish-main-release` 支持幂等重跑）；代码、CHANGELOG 格式问题或缺少 secret 时停止并报告。绝不删除或移动已推送 tag。
