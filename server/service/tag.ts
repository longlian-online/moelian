import type { Tag } from '_db';
import * as dao from '~/server/repository/tag';
import * as workDao from '~/server/repository/work';
import {
	PARAMS_ERROR,
	TAG_NOT_EXISTS,
	TAG_REPEAT,
	TAG_HAS_WORK,
} from '~/server/types/business_exception';

export type ListForAdminInput = dao.ListForAdminInput;
export type CreateTagInput = dao.CreateTagInput;
export type UpdateTagInput = dao.UpdateTagInput;

export const listForAdmin = async (params: ListForAdminInput) => {
	return await dao.listForAdmin(params);
};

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

/**
 * 有关联 → 禁止删除，提示先解绑；无关联 → 直接删除
 */
export const deleteById = async (id: Tag['id']) => {
	const tag = await dao.getById(id);
	if (!tag) throw new TAG_NOT_EXISTS();

	const bindCount = await dao.countTagBindWork(id);
	if (bindCount > 0) {
		throw new TAG_HAS_WORK();
	}
	return await dao.deleteTagWithResource(id, tag.cover_id);
};
// 标签全量查询
export const listAll = async () => {
	return await dao.listAll();
};

/**
 * 给标签追加作品，仅新增关联，保留作品原有的其他标签
 */
export const bindWorks = async (id: Tag['id'], workIds: number[]) => {
	const tag = await dao.getById(id);
	if (!tag) throw new TAG_NOT_EXISTS();

	const uniqueIds = [...new Set(workIds)];
	const validCount = await workDao.countValidWorksByIds(uniqueIds);
	if (validCount !== uniqueIds.length) throw new PARAMS_ERROR();

	const { count } = await dao.batchBindWorksToTag(id, uniqueIds);
	return {
		requested: uniqueIds.length,
		added: count,
		skipped: uniqueIds.length - count,
	};
};

/**
 * 解除标签与作品的关联；只删除该标签的关联，不影响作品的其他标签
 */
export const unbindWorks = async (id: Tag['id'], workIds: number[]) => {
	const tag = await dao.getById(id);
	if (!tag) throw new TAG_NOT_EXISTS();

	const uniqueIds = [...new Set(workIds)];
	const { count } = await dao.batchUnbindWorksFromTag(id, uniqueIds);
	return { requested: uniqueIds.length, removed: count };
};