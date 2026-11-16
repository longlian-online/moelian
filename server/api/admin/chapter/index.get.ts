import { chapterVisitCounts } from '~/server/service/visitCounts';
import { requireAnalyticsAdmin } from '~/server/utils/analytics-auth';
import type { ChapterAdminListRes } from '#shared/dto/admin/chapter';
import { ChapterAdminListReq } from '#shared/dto/admin/chapter';
import { listForAdmin, productReady } from '~/server/service/chapter';

export default defineWrappedResponseHandler(
	async (event): Promise<ChapterAdminListRes> => {
		await requireAnalyticsAdmin(event);
		const query = ChapterAdminListReq.parse(getQuery(event));

		const { list, total } = await listForAdmin({
			equals: {
				id: query.id,
				status: query.status,
				work_id: query.workId,
				content_type: query.contentType,
			},
			like: {
				title: query.title,
			},
			pagination: {
				page: query.page,
				limit: query.limit,
			},
		});

		const visits = await chapterVisitCounts(list.map((item) => item.id));
		return {
			list: list.map((item) => {
				return {
					id: item.id,
					viewCount: visits.get(item.id) ?? 0,
					workId: item.work_id,
					bizNo: item.biz_no,
					no: item.no,
					title: item.title,
					contentType: item.content_type,
					status: item.status,
					uploaderId: item.uploader_id,
					createdAt: item.created_at,
					productReady: productReady(item),
					priority: item.priority,
				};
			}),
			total,
		};
	},
);
