# 主站 GitHub Release 子流程（仅 `main/v*`）

仅在 `main/vX.Y.Z` 推送且 `release.yml` 确认双镜像（GHCR + CNB）构建成功后执行；`api/v*` 与 `admin/v*` 不执行本流程。所有信息查询与发布操作均使用当前环境可用的 Git / GitHub 工具（如 `git`、GitHub CLI、GitHub MCP 或 API），不绑定单一客户端。

## 1. 防重检查

核对远端是否已存在 `main/vX.Y.Z` 对应的 GitHub Release；若已存在且正文与标记无误，直接回报链接并结束，避免重复创建。

## 2. 汇总与筛选变更

确定基线 tag：**稳定版取上一个 `main/v*` 稳定 tag，预发布版取紧邻前序 `main/v*` tag**；梳理「基线 tag → 本次发布提交」之间的全部提交与关联 PR，按普通读者可感知的口径归类：

- **收录**：
  - `apps/main` 的功能新增、视觉/交互/性能/无障碍/SEO 改进与问题修复；
  - 同一窗口内随 `apps/api` 上线且读者可直接感知的体验改善（如注册/登录、验证码、搜索、图片加载提速或稳定性修复）。
- **排除**：
  - 仅涉及 `apps/admin` 后台的改动；
  - 纯工程重构、CI、测试、文档与 `chore(release)` 发版提交；
  - 内部风控、鉴权细节等不宜公开的安全实现信息。

**完成标准**：区间内每条提交均已核对归属，读者可见改动无遗漏、内部/后台改动已过滤。

## 3. 撰写 Release Description（Changesets 风格）

- 仅保留本次有条目的 SemVer 分组：`### Major Changes`、`### Minor Changes`、`### Patch Changes`（不输出空分组）。
- 每条以平实中文写清读者可见变化，附 PR 链接与短 commit hash（无关联 PR 的单提交附短 hash）。
- 末尾附 GitHub 官方 `Full Changelog` 对比链接（存在基线 tag 时）：

```markdown
### Minor Changes

- [#PR](https://github.com/longlian-online/moelian/pull/PR) `shortSha` - 面向读者的中文变更说明。

### Patch Changes

- [#PR](https://github.com/longlian-online/moelian/pull/PR) `shortSha` - 面向读者的问题修复或体验优化说明。

**Full Changelog**: https://github.com/longlian-online/moelian/compare/<previous-main-tag>...<current-main-tag>
```

## 4. 发布与回报

- **标题**：直接使用 Tag 名（`main/vX.Y.Z`）。
- **版本标记**：稳定版设为 `Latest`；预发布版（版本号含 `-` 后缀）标记为 `Pre-release` 且不更新 `Latest`。
- 直接发布为正式 Release（不留草稿）。

**完成标准**：远端 Release 已确认生效，标题、`Latest`/`Pre-release` 标记与正文均符合规范；向用户返回 Release 链接，未执行集群升级时明确报告「镜像与 GitHub Release 已发布，线上部署尚未验证」。
