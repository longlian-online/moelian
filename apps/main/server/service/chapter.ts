import { uuidv7 } from 'uuidv7';

import * as dao from '#server/repository/chapter';
import {
  CHAPTER_UPLOADING,
  DATA_NOT_EXISTS,
  RESOURCE_NOT_READY,
  TITLE_REPEAT,
} from '#server/types/business_exception';
import type { BusinessException } from '#server/types/business_exception';
import { translateConflict } from '#server/types/repository_error';
import type { WorkContentRes } from '#shared/dto/web/work';
import type { Chapter } from '@moelian/db';
import { Status } from '@moelian/db';

import { ContentType, ResourceType } from '../lib/prisma';
import { getResourceById } from '../repository/resource';
import { getDirAllObjectURLMap, getDirAllObjectURLs } from './cos';
import { getDefaultResourceKeyByType, getResourceURLByID } from './resource';

export type ListForAdminInput = dao.ListForAdminInput;
export const listForAdmin = async (params: ListForAdminInput) => dao.listForAdmin(params);

export const deleteById = async (id: Chapter['id']) => {
  const chapter = await dao.getById(id);
  if (!chapter) {
    throw new DATA_NOT_EXISTS();
  }
  await dao.deleteChapter({ id }, chapter.content_id, chapter.product_id);
};

export const updateStatus = async (id: Chapter['id'], status: Status) => {
  const chapter = await dao.getById(id);
  if (!chapter) {
    throw new DATA_NOT_EXISTS();
  }

  if (status === Status.Enable && !productReady(chapter)) {
    throw new RESOURCE_NOT_READY();
  }
  await dao.update(id, { status });
};

export const productReady = (chapter: Chapter): boolean => {
  if (chapter.content_type === ContentType.Novel) {
    return chapter.product_id !== null || chapter.content_id !== null;
  }
  return chapter.product_id !== null;
};

export type UpdateChapterInput = Pick<Chapter, 'title'>;
export const updateByID = async (id: Chapter['id'], data: UpdateChapterInput) => {
  const chapter = await dao.getById(id);
  if (!chapter) {
    throw new DATA_NOT_EXISTS();
  }

  await update(chapter, data);
};

const update = async (chapter: Chapter, data: UpdateChapterInput) => {
  if (
    data.title !== chapter.title &&
    (await dao.count({ title: data.title, work_id: chapter.work_id })) > 0
  ) {
    throw new TITLE_REPEAT();
  }
  await dao.update(chapter.id, data);
};

export type UploadContentInput = Omit<dao.UploadContentInput, 'rawContentId'>;
export const uploadContent = async (id: Chapter['id'], data: UploadContentInput) => {
  await dao.uploadContent(id, {
    ...data,
    rawContentId: (await dao.getById(id))?.content_id ?? null,
  });
};

const createConflictErrors: Record<dao.ChapterCreateConflict, () => BusinessException> = {
  WORK_NOT_FOUND: () => new DATA_NOT_EXISTS(),
  TITLE_REPEAT: () => new TITLE_REPEAT(),
  UPLOADING: () => new CHAPTER_UPLOADING(),
};

export type CreateChapterInput = Omit<dao.CreateChapterInput, 'biz_no'> &
  Partial<Pick<dao.CreateChapterInput, 'biz_no'>>;
// 标题校验和编号分配都在仓储层的作品锁内完成，这里只负责翻译冲突原因。
export const create = (data: CreateChapterInput) =>
  translateConflict(dao.create({ ...data, biz_no: data.biz_no ?? uuidv7() }), createConflictErrors);

export const getContentByID = async (id: Chapter['id'], baseURL: string) => {
  const chapter = await dao.getEnableById(id);
  if (!chapter) {
    throw new DATA_NOT_EXISTS();
  }

  let res: WorkContentRes = {
    chapterId: chapter.id,
    type: 'Manga',
    work: {
      id: chapter.Work.id,
      title: chapter.Work.title,
      author: chapter.Work.author,
      serialStatus: chapter.Work.serial_status,
    },
    chapters: [],
  };
  switch (chapter.content_type) {
    case 'Manga': {
      res = {
        ...res,
        type: ResourceType.Manga,
        manga: {
          urls: await getMangaContent(chapter.product_id),
        },
      };
      break;
    }
    case 'Novel': {
      const content = await getNovelContent(chapter, baseURL);
      res = {
        ...res,
        type: ResourceType.Novel,
        novel: {
          ...content,
        },
      };
    }
  }

  const chapters = await dao.listChapterForIndex({ workID: chapter.work_id });
  res.chapters = chapters.map((item) => ({
    id: item.id,
    title: item.title,
    no: item.no,
  }));

  return res;
};

const getMangaContent = async (resourceID: number | null) =>
  getDirResourceWithDefault(resourceID, ResourceType.ExtractManga);

const getDirResourceWithDefault = async (resourceID: number | null, resourceType: ResourceType) => {
  let key = getDefaultResourceKeyByType(resourceType);

  if (resourceID) {
    const resource = await getResourceById(resourceID, Status.Enable);
    if (resource) {
      key = resource.key;
    }
  }

  return await getDirAllObjectURLs(key);
};

const getDirResourceMapWithDefault = async (
  resourceID: number | null,
  resourceType: ResourceType,
) => {
  let key = getDefaultResourceKeyByType(resourceType);

  if (resourceID) {
    const resource = await getResourceById(resourceID, Status.Enable);
    if (resource) {
      key = resource.key;
    }
  }

  return await getDirAllObjectURLMap(key);
};

/** product_id 对应新版提取目录（含 index.json），content_id 对应旧版单 DOCX 文件。 */
const getNovelContent = async (novel: Chapter, baseUrl: string) => {
  if (novel.product_id) {
    const urls = await getDirResourceMapWithDefault(novel.product_id, ResourceType.ExtractNovel);

    const urlMap: Record<string, string> = {};
    for (const url of urls) {
      urlMap[url.key] = url.url;
    }

    return {
      urlMap,
    };
  }
  if (novel.content_id) {
    return {
      url: await getResourceURLByID(novel.content_id, baseUrl, ResourceType.Novel),
    };
  }
  return {};
};

export const workHasChapter = async (workID: number) => (await dao.count({ work_id: workID })) > 0;

export const chapterUpdate = async (data: { id: number; priority: number; title: string }) =>
  translateConflict(dao.chapterUpdate(data), createConflictErrors);

export const publishAll = async (workId: number) => {
  const result = await dao.publishAllReady(workId);
  if (!result) throw new DATA_NOT_EXISTS();
  return result;
};
