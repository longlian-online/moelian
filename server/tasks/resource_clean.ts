import logger from '~/server/lib/winston';
import { deleteExpiredResource } from '~/server/service/resource';
import { cleanExpiredUploads } from '~/server/service/upload';

export default defineTask({
  meta: { name: 'resource_clean', description: '清除无用资源' },
  async run() {
    logger.info('正在运行资源清理任务...');
    try {
      await cleanExpiredUploads();
      await deleteExpiredResource();
      logger.info('资源清理任务完成');
      return { result: '清理完成' };
    } catch (error) {
      logger.error('资源清理任务失败', error);
      throw error;
    }
  },
});
