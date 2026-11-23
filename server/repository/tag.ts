import type { Prisma, Tag, Resource } from '_db';
import type { PageRequestSchema } from '#shared/dto';
import { pagination, useDB } from '~/server/utils/db';
import dayjs from 'dayjs';
import { ResourceType, Status } from '_db';

export type ListForAdminInput = {
	equals: Partial<Pick<Tag, 'id'>>;
	like: Partial<Pick<Tag, 'content'>>;
	pagination: PageRequestSchema;
};
export type CreateTagInput = Pick<Tag, 'content'> & {
	cover_id: number;
};
export type UpdateTagInput = Partial<Pick<Tag, 'content'>> & {
	cover_id?: number;
};

/**
 * 标签分页列表查询
 */
export const listForAdmin = async (params: ListForAdminInput) => {
	const where: Prisma.TagWhereInput = {
		...params.equals,
		content: params.like.content
			? { contains: params.like.content }
			: undefined,
		deleted_at: null,
	};

	const [total, list] = await Promise.all([
		useDB().tag.count({ where }),
		useDB().tag.findMany({
			where,
			include: { Cover: true },
			...pagination(params.pagination),
			orderBy: [{ id: 'desc' }, { content: 'asc' }],
		}),
	]);
	return { total, list };
};

/**
 * 新增标签
 */
export const create = async (data: CreateTagInput) => {
	const now = dayjs().toDate();

	const sql = [
		useDB().tag.create({
			data: {
				...data,
				created_at: now,
				updated_at: now,
			},
		}),
		useDB().resource.update({
			where: { id: data.cover_id },
			data: {
				status: Status.Enable,
			}
		})
	]

	return useDB().$transaction(sql);
};

/**
 * 修改标签(名称/封面)
 */
export const update = async (id: Tag['id'], data: UpdateTagInput) => {
	const db = useDB();
	const { cover_id: coverId } = data;
	const updateTag = {
		where: { id, deleted_at: null },
		data: { ...data, updated_at: dayjs().toDate() },
	};
	if (coverId === undefined) {
		return db.tag.update(updateTag);
	}

	return db.$transaction(async (tx) => {
		// 串行处理同一标签的封面替换，避免并发请求遗漏中间产生的旧封面。
		await tx.$queryRaw`SELECT id FROM "Tag" WHERE id = ${id} FOR UPDATE`;
		const tag = await tx.tag.findUniqueOrThrow({
			where: { id, deleted_at: null },
			select: { cover_id: true },
		});
		const cover = await tx.resource.updateMany({
			where: { id: coverId, type: ResourceType.Cover, cleanup_claimed_at: null },
			data: { status: Status.Enable },
		});
		if (cover.count === 0) return null;
		const updated = await tx.tag.update(updateTag);
		if (tag.cover_id !== null && tag.cover_id !== coverId) {
			await tx.resource.updateMany({
				where: {
					id: tag.cover_id,
					tags: { none: { deleted_at: null } },
					NOT: { Work: { is: { deleted_at: null } } },
				},
				data: { status: Status.Disable },
			});
		}
		return updated;
	});
};

/**
 * 根据ID查询标签详情
 */
export const getById = async (id: Tag['id']) => {
	return useDB().tag.findFirst({
		where: { id, deleted_at: null },
		include: { Cover: true },
	});
};

export const deleteTagWithResource = async (
	id: Tag['id'],
	coverId: Resource['id'] | null,
) => {
	const sql: Prisma.PrismaPromise<unknown>[] = [
		useDB().tag.update({
			where: { id },
			data: { deleted_at: dayjs().toDate() },
		}),
	];
	if (coverId) {
		sql.push(
			useDB().resource.update({
				where: { id: coverId },
				data: { status: Status.Disable },
			}),
		);
	}
	return useDB().$transaction(sql);
};
export const deleteTag = async (id: Tag['id']) => {
	return useDB().tag.update({
		where: { id },
		data: { deleted_at: dayjs().toDate() },
	});
};

/**
 * 根据标签名查重
 */
export const getByContent = async (content: string) => {
	return useDB().tag.findFirst({ where: { content, deleted_at: null } });
};

/**
 * 只统计未删除作品的关联
 */
export const countTagBindWork = async (id: Tag['id']) => {
	return useDB().workTags.count({
		where: {
			tag_id: id,
			tag: { deleted_at: null },
			work: { deleted_at: null },
		},
	});
};
/**
 * 校验标签
 */
export const countValidTagsByIds = async (ids: number[]) => {
	if (ids.length === 0) return 0;
	return useDB().tag.count({
		where: {
			id: { in: ids },
			deleted_at: null,
		},
	});
};
/**
 * 给标签批量追加作品；已绑定的作品由唯一索引跳过，重复提交不会产生重复关联
 */
export const batchBindWorksToTag = async (
	tagId: Tag['id'],
	workIds: number[],
	tx: Prisma.TransactionClient = useDB(),
) => {
	if (workIds.length === 0) return { count: 0 };
	return tx.workTags.createMany({
		data: workIds.map((workId) => ({ work_id: workId, tag_id: tagId })),
		skipDuplicates: true,
	});
};

/** 批量解除标签与作品的关联；不存在的关联会被忽略 */
export const batchUnbindWorksFromTag = async (
	tagId: Tag['id'],
	workIds: number[],
	tx: Prisma.TransactionClient = useDB(),
) => {
	if (workIds.length === 0) return { count: 0 };
	return tx.workTags.deleteMany({
		where: { tag_id: tagId, work_id: { in: workIds } },
	});
};
/**
 * 标签全量查询（新增作品数量统计）
 */
export const listAll = async () => {
	return useDB().tag.findMany({
		where: { deleted_at: null },
		include: {
			Cover: true,
			workTags: {
				where: {
					work: {
						deleted_at: null,
						status: 'Enable'
					}
				},
				select: { id: true }
			}
		},
		orderBy: [{ id: 'desc' }],
	});
};
