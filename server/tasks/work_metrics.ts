import logger from '#server/lib/winston';
import { runHourlyWorkMetrics } from '#server/service/work-metrics';

export default defineTask({
  meta: { name: 'work_metrics', description: '汇总上一小时作品阅读指标' },
  async run() {
    if (import.meta.dev) return { result: '开发环境跳过' };
    try {
      const statHour = await runHourlyWorkMetrics();
      return { result: `已汇总 ${statHour.toISOString()}` };
    } catch (error) {
      logger.error('作品小时指标汇总失败', error);
      throw error;
    }
  },
});
