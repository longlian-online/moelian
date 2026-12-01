import * as dao from '#server/repository/tag';
import * as workDao from '#server/repository/work';
import {
  PARAMS_ERROR,
  TAG_HAS_WORK,
  TAG_NOT_EXISTS,
  TAG_REPEAT,
} from '#server/types/business_exception';
import type { TagWorksBinding } from '#shared/dto/admin/tag';
import type { Tag } from '@moelian/db';

export type ListForAdminInput = dao.ListForAdminInput;
export type CreateTagInput = dao.CreateTagInput;
export type UpdateTagInput = dao.UpdateTagInput;

export const listForAdmin = async (params: ListForAdminInput) => await dao.listForAdmin(params);

export const create = async (data: CreateTagInput) => {
  const existTag = await dao.getByContent(data.content);
  if (existTag) throw new TAG_REPEAT();
  return await dao.create(data);
};

export const updateById = async (id: Tag['id'], data: UpdateTagInput) => {
  const tag = await dao.getById(id);
  if (!tag) throw new TAG_NOT_EXISTS();
  if (data.content && data.content !== tag.content) {
    const existTag = await dao.getByContent(data.content);
    if (existTag) throw new TAG_REPEAT();
  }
  return await dao.update(id, data);
};

export const deleteById = async (id: Tag['id']) => {
  const tag = await dao.getById(id);
  if (!tag) throw new TAG_NOT_EXISTS();

  const bindCount = await dao.countTagBindWork(id);
  if (bindCount > 0) {
    throw new TAG_HAS_WORK();
  }
  return await dao.deleteTagWithResource(id, tag.cover_id);
};

export const listAll = async () => await dao.listAll();

export const syncWorks = async (id: Tag['id'], bindings: Array<TagWorksBinding>) => {
  const tag = await dao.getById(id);
  if (!tag) throw new TAG_NOT_EXISTS();

  // 同一作品可能被多次提交，以最后一次为准
  const target = new Map<number, boolean>();
  bindings.forEach(({ workId, bound }) => target.set(workId, bound));
  const bind = [...target.entries()].filter(([, bound]) => bound).map(([workId]) => workId);
  const unbind = [...target.entries()].filter(([, bound]) => !bound).map(([workId]) => workId);
  const ids = [...target.keys()];
  if (ids.length === 0) return { added: 0, removed: 0 };

  const validCount = await workDao.countValidWorksByIds(ids);
  if (validCount !== ids.length) throw new PARAMS_ERROR();

  return useDB().$transaction(async (tx) => {
    const { count: added } = await dao.batchBindWorksToTag(id, bind, tx);
    const { count: removed } = await dao.batchUnbindWorksFromTag(id, unbind, tx);
    return { added, removed };
  });
};
