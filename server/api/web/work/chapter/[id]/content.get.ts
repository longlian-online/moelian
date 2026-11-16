import { chapterVisitCounts } from '~/server/service/visitCounts';
import { getContentByID } from '~/server/service/chapter';
import type { WorkContentRes } from '~/shared/dto/web/work';

export default defineWrappedResponseHandler(
	async (event): Promise<WorkContentRes> => {
		const id = getId(event);

		const baseUrl = useRuntimeConfig(event).storage.cos.url;
		const content = await getContentByID(id, baseUrl);
		const counts = await chapterVisitCounts(
			content.chapters.map((chapter) => chapter.id),
		);
		return {
			...content,
			chapters: content.chapters.map((chapter) => ({
				...chapter,
				viewCount: counts.get(chapter.id) ?? 0,
			})),
		};
	},
);
