# 常用项目工具与环境入口

管理外部协作平台、可观测性看板、制品库与站点环境地址。部署架构与发布流水线见 [deployment.md](./deployment.md)，日常交付流程见 [delivery.md](../agents/delivery.md)。

## 协作与监控工具

- **Linear**：记录需求与缺陷、跟踪开发进度并与 GitHub PR 关联 — <https://linear.app/>
- **Grafana**：查询服务端日志，按时间、服务或 `request_id` 排查异常 — <https://grafana.longlian.online/>
- **Umami** 可查看页面访问、流量来源、分享和搜索埋点，以及[主站前端异常与性能监控](./observability.md)。<https://umami.longlian.online/>
- **CNB**：国内镜像与静态制品托管平台 — <https://cnb.cool/>
  - 发布后核对镜像与制品版本：<https://cnb.cool/longlian.online/moelian/-/packages?type=docker&ordering=last_push_at>
- **腾讯云**：提供云服务器与 COS 对象存储（封面、头像、漫画图片、小说正文与插图） — <https://www.tencentcloud.com/>

## 站点与管理端

- **公开阅读主站（正式服）**：<https://moelian.longlian.online/>
- **公开阅读主站（测试服）**：<https://sit.moelian.longlian.online/>
- **独立管理后台**：部署于独立子域（主站不含 `/admin` 路由）
