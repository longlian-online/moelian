import { listLastChapterByWorkIDs } from '#server/repository/chapter';
import * as dao from '#server/repository/work-search';

export const suggestForWeb = async (key: string) => dao.suggestForWeb(key);

export const searchRecommendationsForWeb = async () => dao.searchRecommendationsForWeb();

export const popularWorksForWeb = async (input: dao.PopularWorksInput) => {
  const list = await dao.popularWorksForWeb(input);
  if (!list.length) return [];
  const chapters = await listLastChapterByWorkIDs(list.map((item) => item.id));
  const chapterByWorkId = new Map(chapters.map((chapter) => [chapter.work_id, chapter]));
  const result = [];
  for (const item of list) {
    const chapter = chapterByWorkId.get(item.id);
    result.push({
      ...item,
      lastNo: chapter?.no ?? null,
      chapterUpdatedAt: chapter?.created_at ?? null,
    });
  }
  return result;
};
