import { deleteExpiredResource } from '~/server/service/resource';
import { cleanExpiredUploads } from '~/server/service/upload';
import logger from '~/server/lib/winston';

export default defineTask({
	meta: { name: 'resource_clean', description: '清除无用资源' },
	async run() {
		// Skip before either cleanup service can claim or mutate database records.
		if (useRuntimeConfig().storage.cos.readOnly) {
			logger.info('COS 只读保护已启用，跳过资源清理任务');
			return { result: 'COS 只读，跳过清理' };
		}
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
