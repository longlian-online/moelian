# 导航搜索与独立搜索页

## 站内搜索与下拉联想

搜索框在桌面与手机上共用：

- **空输入框聚焦**：按需请求并展示最近 24 个整小时的阅读热度最高的最多 5 部已发布作品（按章节打开次数排序，同分看读完次数，不足时按最近章节更新时间补足），结果在客户端共享缓存 5 分钟，避免切页或移动端搜索框重建时重复请求。
- **关键词联想**：输入关键词后经过 150ms 防抖并按 `trim()` 去重，按书名（`title`）、作者（`author`）或汉化组（`group`）大小写不敏感包含匹配，最多返回 8 部作品。
- **即时筛选边界**：仅在列表页（`/search`、`/manga`、`/novel`、`/classify/[tagId]`）输入停顿约 250ms 后通过 `router.replace` 自动筛选，并区分自身同步与外部路由变化以避免反向吞字；非列表页（详情页、分类总览、设置页、反馈页等）输入时仅展示下拉联想，不自动跳转。
- **手动提交跳转**：在任意页面按回车、点击搜索按钮或点击「搜索全部相关作品」时，上报 `search_submit` 埋点并跳转至独立搜索页 `/search`。

## 独立搜索页（`/search`）与「大家都在看」

- **三 Tab 切换**：提供「漫画&小说」（默认）、「漫画」、「小说」三个 Tab，通过 URL 参数 `?key=...&tab=all|manga|novel` 同步状态；切换 Tab 时保留当前搜索词。
- **搜索结果卡片**：复用药笺纸样式卡片（`WorkPaperItem.vue`），展示 3D 封面、标题、作者与汉化组、简介摘要、连载状态与章节数；在「漫画&小说」混合结果中附带作品类型标识。
- **「大家都在看」榜单**：`/api/web/work/popular` 读取最近 24 个整小时的 `WorkMetricBucket`，按章节打开次数、读完次数、最新公开章节时间和作品 ID 依次降序返回漫画/小说各自前 4（不足时按近期更新补足）。作品详情页通过 `excludeId` 排除当前作品；搜索页空关键词时展示漫画与小说各自完整前 4。

Nitro 定时任务 `work_metrics` 每小时第 5 分钟汇总刚结束的整小时。北京时间每天 05:05 的同一次调度先汇总当天 04:00 至 05:00，再重算并覆盖昨天的小时和日汇总。统计使用事件入库时间，按北京时间自然日累计。数据库迁移、历史回填和对账步骤见 [作品指标与运维](./work-metrics.md)。

## 文件职责

- `app/pages/search.vue`：独立搜索页、三 Tab 切换、无限滚动结果与空态「大家都在看」展示。
- `app/components/common/WorkPaperItem.vue`：纸张样式作品条目卡片（搜索结果与「大家都在看」共用）。
- `app/components/common/WorkRecommendations.vue`：「大家都在看」纸张卡片容器。
- `app/components/layout/BaseNav.vue`：导航搜索入口、列表页即时筛选与路由同步。
- `app/components/common/WorkSearchField.vue`：输入框、下拉联想与键盘交互。
- `app/composables/useLiveSearch.ts`：列表页延时筛选及中文输入法状态。
- `app/composables/useSearchSuggestions.ts`：联想防抖去重、客户端共享缓存与竞态处理。
- `server/api/web/work/suggest.get.ts`：关键词联想接口。
- `server/api/web/work/search-recommendations.get.ts`：下拉热度推荐接口。
- `server/api/web/work/popular.get.ts`：「大家都在看」最近 24 个整小时的热门榜单接口。
- `server/service/work-search.ts`：搜索与热门榜单服务层。
- `server/repository/work-search.ts`：联想与小时汇总热度查询。
- `server/repository/work.ts`：公开作品列表查询（支持跨类型与 `title`/`author`/`group` 大小写不敏感检索）。
- `shared/dto/web/work.ts`：参数校验和返回契约。
