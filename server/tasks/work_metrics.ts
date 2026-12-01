import logger from '#server/lib/winston';
import { createScheduledWorkMetricsRunner } from '#server/service/work-metrics';

const runScheduledWorkMetrics = createScheduledWorkMetricsRunner();

export default defineTask({
  meta: { name: 'work_metrics', description: '汇总作品阅读指标' },
  async run() {
    if (import.meta.dev) return { result: '开发环境跳过' };
    try {
      await runScheduledWorkMetrics();
      return { result: '汇总完成' };
    } catch (error) {
      logger.error('作品统计定时汇总失败', error);
      throw error;
    }
  },
});
