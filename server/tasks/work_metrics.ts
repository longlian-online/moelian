import logger from '#server/lib/winston';
import { scheduledWorkMetrics } from '#server/service/work-metrics';

export default defineTask({
  meta: { name: 'work_metrics', description: '汇总作品阅读指标' },
  async run() {
    if (import.meta.dev) return { result: '开发环境跳过' };
    try {
      await scheduledWorkMetrics.run();
      return { result: '汇总完成' };
    } catch (error) {
      logger.error('作品统计定时汇总失败', error);
      throw error;
    }
  },
});
