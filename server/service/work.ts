import {
  getLastChapterByWorkIDs,
  listChapterForIndex,
  listLastChapterByWorkIDs,
} from '~/server/repository/chapter';
import * as tagDao from '~/server/repository/tag';
import type { Resource, Work } from '~~/generated/prisma/client';

import * as dao from '../repository/work';
import {
  DATA_NOT_EXISTS,
  PARAMS_ERROR,
  TAG_NOT_EXISTS,
  TITLE_REPEAT,
  WORK_HAS_CHAPTER,
} from '../types/business_exception';
import { workHasChapter } from './chapter';

type CreateWorkInput = dao.CreateWorkInput;

export const create = async (data: CreateWorkInput) => {
  await checkTitle(data.title);

  const work = await dao.create(data);
  return work;
};

// 检查标题是否重复
const hasRepeatTitle = async (title: string) => {
  const count = await dao.count({ title });
  return count !== 0;
};

const checkTitle = async (title: string) => {
  const hasRepeated = await hasRepeatTitle(title);
  if (hasRepeated) {
    throw new TITLE_REPEAT();
  }
};

export const deleteById = async (id: Work['id']) => {
  const work = await dao.getWorkByID(id);
  if (!work) {
    throw new DATA_NOT_EXISTS();
  }

  if (await workHasChapter(id)) {
    throw new WORK_HAS_CHAPTER();
  }

  await dao.deleteWorkAndResource({ id }, work.cover_id);
};

type ListForAdminInput = dao.ListForAdminInput;
export const listForAdmin = async (input: ListForAdminInput) => await dao.listForAdmin(input);

type UpdateInput = Required<Omit<dao.UpdateInput, 'cover_id' | 'status' | 'group'>> & {
  group: string | null | undefined;
};
export const updateByID = async (id: Work['id'], input: UpdateInput) => {
  const work = await dao.getWorkByID(id);
  if (!work) {
    throw new DATA_NOT_EXISTS();
  }

  await update(work, input);
};

export const update = async (work: Work, data: UpdateInput) => {
  if (data.title !== work.title && (await dao.count({ title: data.title })) > 0) {
    throw new TITLE_REPEAT();
  }
  await dao.updateById(work.id, data);
};

export const updateCover = async (id: Work['id'], coverId: Resource['id']) => {
  const rwaCoverId = await dao.getWorkCoverById(id);
  await dao.updateCover(id, coverId, rwaCoverId);
};

export const updateStatus = async (id: Work['id'], status: Work['status']) => {
  await dao.updateById(id, { status });
};

export type ListForWebInput = dao.ListForWebInput;
export const listForWeb = async (input: ListForWebInput) => {
  const { list, total } = await dao.listForWeb(input);
  if (list.length === 0) {
    return {
      list: [],
      total,
    };
  }
  const workIDs = list.map((item) => item.id);
  const chapters = await listLastChapterByWorkIDs(workIDs);

  const result = [];
  for (const item of list) {
    const chapter = chapters.find((c) => c.work_id === item.id);
    result.push({
      ...item,
      lastNo: chapter?.no ?? null,
      chapterUpdatedAt: chapter?.created_at ?? null,
    });
  }
  return {
    list: result,
    total,
  };
};

export const detailForWeb = async (id: Work['id']) => {
  const work = await dao.detailForWeb(id);
  if (!work) {
    throw new DATA_NOT_EXISTS();
  }
  const lastChapter = await getLastChapterByWorkIDs(work.id);

  const chapters = await listChapterForIndex({ workID: id });

  return {
    work,
    lastChapter,
    chapters,
  };
};

/**
 * 逻辑：1.校验作品是否存在 2.清空旧标签 3.绑定新标签
 */
export const updateWorkTags = async (workId: number, tagIds: Array<number>) => {
  const work = await dao.getWorkByID(workId);
  if (!work) throw new TAG_NOT_EXISTS();
  //校验 tagIds 是否存在且未删除
  const validCount = await tagDao.countValidTagsByIds(tagIds);
  if (validCount !== tagIds.length) throw new PARAMS_ERROR();
  await useDB().$transaction(async (tx) => {
    await dao.clearWorkTags(workId, tx);
    await dao.batchBindWorkTags(workId, tagIds, tx);
  });
};
type RecommendByTagsInput = dao.RecommendByTagsInput;
export const recommendWorks = async (input: RecommendByTagsInput) => {
  const list = await dao.recommendByTags(input);
  if (!list.length) return [];
  const workIDs = list.map((item) => item.id);
  const chapters = await listLastChapterByWorkIDs(workIDs);
  const result = [];
  for (const item of list) {
    const chapter = chapters.find((c) => c.work_id === item.id);
    result.push({
      ...item,
      lastNo: chapter?.no ?? null,
      chapterUpdatedAt: chapter?.created_at ?? null,
    });
  }
  return result;
};
