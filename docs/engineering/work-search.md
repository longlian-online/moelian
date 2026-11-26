# 导航搜索

搜索框在桌面与手机上共用，输入框为空时随机推荐最多五部已发布作品；输入关键词后按书名或作者包含匹配，下拉最多展示八部作品，支持英文大小写混合输入。

下拉联想立即请求，页面作品列表在输入停顿约 250 毫秒后自动筛选。中文输入法组词期间暂停，确认文字后再筛选。自动筛选替换当前网址，保留标签等条件；清空、手动提交、选择作品或离开页面时取消未执行的自动筛选。

上下方向键选择候选，回车打开选中作品或执行完整搜索，Esc 先关闭下拉框。随机推荐在组件内缓存五分钟；重复展开使用缓存，过期后重新读取。旧请求失败或迟到不会覆盖新关键词的结果，加载失败时仍可手动搜索。

查询只返回已发布、未删除的作品；关键词接口最多接收 100 个字符，返回书名、作者、类型和封面，不暴露其他作品字段。随机推荐直接读取作品库，不依赖外部统计服务，不需要数据库迁移或新增环境配置。

## 文件职责

- `app/components/layout/BaseNav.vue`：导航入口、页面列表筛选和路由同步。
- `app/components/common/WorkSearchField.vue`：输入框、候选列表和键盘交互。
- `app/composables/useLiveSearch.ts`：延时筛选及中文输入法状态。
- `app/composables/useSearchSuggestions.ts`：联想请求、缓存和竞态处理。
- `server/api/web/work/suggest.get.ts`：关键词联想接口。
- `server/api/web/work/search-recommendations.get.ts`：随机推荐接口。
- `server/service/work-search.ts`：搜索服务入口。
- `server/repository/work-search.ts`：搜索和随机推荐查询。
- `shared/dto/web/work.ts`：参数校验和返回契约。
