import { cleanupWorkVisitReceipts } from '~/server/service/workVisit';

export default defineTask({
	meta: {
		name: 'work_visit_receipt_clean',
		description: '清理超过保留期的作品访问回执',
	},
	async run() {
		const deleted = await cleanupWorkVisitReceipts();
		return { result: { deleted } };
	},
});
