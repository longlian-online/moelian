import {
	workVisitCounts,
	chapterVisitCounts,
} from '~/server/service/visitCounts';
import { WorkDetailParams } from '#shared/dto/web/work';
import type { WorkDetailRes } from '#shared/dto/web/work';
import { detailForWeb } from '~/server/service/work';
import { getResourceURL } from '~/server/service/resource';
import { ResourceType } from '_db';

export default defineWrappedResponseHandler(
	async (event): Promise<WorkDetailRes> => {
		const { id } = WorkDetailParams.parse(getRouterParams(event));
		const { work, lastChapter, chapters } = await detailForWeb(id);

		const [visits, chapterVisits] = await Promise.all([
			workVisitCounts([id]),
			chapterVisitCounts(chapters.map((item) => item.id)),
		]);
		const baseUrl = useRuntimeConfig(event).storage.cos.url;
		const tags = work.workTags
			.map((workTag) => workTag.tag?.content)
			.filter((content) => content !== undefined);
		return {
			author: work.author,
			chapterList: chapters.map((item) => ({
				id: item.id,
				title: item.title,
				no: item.no,
				viewCount: chapterVisits.get(item.id) ?? 0,
			})),
			chapterUpdatedAt: lastChapter?.created_at ?? null,
			coverUrl: getResourceURL(work.Cover, baseUrl, ResourceType.Cover),
			description: work.description,
			id: work.id,
			viewCount: visits.get(id)?.viewCount ?? 0,
			chapterViewCount: visits.get(id)?.chapterViewCount ?? 0,
			lastNo: lastChapter?.no ?? null,
			lastChapterName: lastChapter?.title ?? null,
			lengthType: work.length_type,
			serialType: work.serial_status,
			title: work.title,
			tags: tags,
		};
	},
);
