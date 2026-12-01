import logger from '#server/lib/winston';
import { runDailyWorkMetrics } from '#server/service/work-metrics';

export default defineTask({
  meta: { name: 'work_metrics', description: '汇总昨日作品阅读日指标' },
  async run() {
    if (import.meta.dev) return { result: '开发环境跳过' };
    try {
      const statDate = await runDailyWorkMetrics();
      return { result: statDate ? `已汇总 ${statDate}` : '非汇总时段跳过' };
    } catch (error) {
      logger.error('作品日指标汇总失败', error);
      throw error;
    }
  },
});
