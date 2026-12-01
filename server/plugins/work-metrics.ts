import logger from '#server/lib/winston';
import { scheduledWorkMetrics } from '#server/service/work-metrics';

export default defineNitroPlugin(() => {
  if (import.meta.dev || process.env.NODE_ENV === 'test') return;
  void scheduledWorkMetrics.recover().catch((error: unknown) => {
    logger.error('作品统计启动补算失败', error);
  });
});
