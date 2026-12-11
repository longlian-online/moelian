# 项目工具与环境

## 常用工具

- **Linear** 用于记录需求和 Bug、跟踪开发进度，并与对应的 GitHub PR 关联。[打开 Linear](https://linear.app/)
- **Grafana** 用于查看服务端日志，可按时间、服务或请求 ID 排查异常。[打开 Grafana](https://grafana.longlian.online/)
- **Umami** 用于查看页面访问、流量来源和分享、搜索等埋点事件。[打开 Umami](https://umami.longlian.online/)
- **CNB** 是类似 GitHub 的代码协作与制品托管平台，国内访问通常较快。[打开 CNB](https://cnb.cool/)
  - 发布后在这里确认镜像版本。[查看 moelian Docker 制品](https://cnb.cool/longlian.online/moelian/-/packages?type=docker&ordering=last_push_at)
- **腾讯云** 提供云服务器和 COS 对象存储。COS 存放封面、漫画图片、小说正文和插图。[打开腾讯云](https://www.tencentcloud.com/)

## 站点与管理端

- **公开阅读主站（正式服）** 面向读者开放。[打开正式服](https://moelian.longlian.online/)
- **公开阅读主站（测试服）** 用于验收测试环境改动。[打开测试服](https://sit.moelian.longlian.online/)
- **独立管理后台** 部署在独立子域（主站不含 `/admin` 路由）。

部署架构、CI/CD 与发布流程见 [部署与 CI/CD 架构](engineering/deployment.md) 与 [开发说明](开发说明.md#分支与环境)。
