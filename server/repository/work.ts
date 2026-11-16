import type { PageRequestSchema } from '~/shared/dto';
import type { Resource, Work, ContentType } from '_db';
import { Prisma, Status } from '_db';
import dayjs from 'dayjs';
import { pagination } from '~/server/utils/db';
import type { SortType, TagMatchMode } from '#shared/dto/web/work';

export type CreateWorkInput = Omit<
	Work,
	| 'id'
	| 'latest_chapter'
	| 'content_updated_at'
	| 'created_at'
	| 'updated_at'
	| 'deleted_at'
	| 'cover_id'
	| 'group'
> & Partial<Pick<Work, 'group'>>;

export const create = async (data: CreateWorkInput) => {
	return useDB().work.create({
		data,
	});
};

export type CountWorkInput = Pick<Work, 'title'>;
export const count = async (params: CountWorkInput) => {
	return useDB().work.count({
		where: {
			title: params.title,
			deleted_at: null,
		},
	});
};

export type ListForAdminInput = {
	equals?: Partial<
		Pick<
			Work,
			| 'id'
			| 'content_type'
			| 'length_type'
			| 'status'
			| 'type_id'
			| 'serial_status'
		>
	>;
	like?: Partial<Pick<Work, 'author' | 'title'>>;
	tags?: string[];
	pagination: PageRequestSchema;
};
export const listForAdmin = async (params: ListForAdminInput) => {
	const where: Prisma.WorkWhereInput = {
		...params.equals,
		title: { contains: params.like?.title },
		author: { contains: params.like?.author },
		deleted_at: { equals: null },
	};
	const includeConfig = {
		Cover: true,
		workTags: {
			where: { tag: { deleted_at: null } },
			select: { tag: { select: { content: true } } },
		},
	};
	const tags = params.tags;
	if (tags && tags.length > 0) {
		const existingTags = await useDB().tag.findMany({
			where: { content: { in: tags }, deleted_at: null },
			select: { content: true },
		});
		if (existingTags.length !== tags.length) {
			return { total: 0, list: [] };
		}
		const tagCount = tags.length;
		const matchWorkIds = await useDB().workTags.findMany({
			where: {
				tag: { content: { in: tags }, deleted_at: null },
				work: { deleted_at: null },
			},
			select: { work_id: true, tag_id: true },
			distinct: ['work_id', 'tag_id'],
		});
		const workTagCountMap = new Map<number, number>();
		matchWorkIds.forEach((item) => {
			workTagCountMap.set(
				item.work_id,
				(workTagCountMap.get(item.work_id) || 0) + 1,
			);
		});
		const workIds = Array.from(workTagCountMap.entries())
			.filter(([_, count]) => count === tagCount)
			.map(([id]) => id);
		if (workIds.length === 0) {
			return { total: 0, list: [] };
		}
		const [total, list] = await Promise.all([
			useDB().work.count({ where: { ...where, id: { in: workIds } } }),
			useDB().work.findMany({
				include: includeConfig,
				where: { ...where, id: { in: workIds } },
				...pagination(params.pagination),
				orderBy: { id: 'desc' },
			}),
		]);
		return { total, list };
	}
	const [total, list] = await Promise.all([
		useDB().work.count({ where }),
		useDB().work.findMany({
			include: includeConfig,
			where,
			...pagination(params.pagination),
			orderBy: { id: 'desc' },
		}),
	]);
	return { total, list };
};

export type UpdateInput = Partial<
	Pick<
		Work,
		| 'title'
		| 'type_id'
		| 'content_type'
		| 'author'
		| 'group'
		| 'description'
		| 'length_type'
		| 'cover_id'
		| 'status'
		| 'serial_status'
	>
>;

export const updateById = async (id: Work['id'], data: UpdateInput) => {
	return useDB().work.update({
		where: {
			id,
		},
		data,
	});
};

/**
 * 更新作品封面，同时更新资源状态为已上传
 * @param workId
 * @param coverId
 * @param rawCoverId 原封面,如果没有原封面，则不传
 */
export const updateCover = async (
	workId: Work['id'],
	coverId: Resource['id'],
	rawCoverId: Resource['id'] | null,
) => {
	const sql = [
		useDB().work.update({
			where: { id: workId },
			data: { cover_id: coverId },
		}),
		useDB().resource.update({
			where: { id: coverId },
			data: { status: Status.Enable },
		}),
	];
	if (rawCoverId) {
		sql.push(
			useDB().resource.update({
				where: { id: rawCoverId },
				data: { status: Status.Disable },
			}),
		);
	}
	await useDB().$transaction(sql);
};

export const getWorkCoverById = async (id: Work['id']) => {
	const result = await useDB().work.findFirst({
		where: { id },
		select: { cover_id: true },
	});
	return result?.cover_id ?? null;
};

export const getWorkByID = async (id: Work['id']) => {
	return useDB().work.findFirst({
		where: { id },
	});
};

export const getWorkByBizNo = async (bizID: Work['biz_no']) => {
	return useDB().work.findFirst({
		where: { biz_no: bizID },
	});
};

export const getWorkByTitle = async (title: string) => {
	return useDB().work.findFirst({
		where: { title, deleted_at: { equals: null } },
	});
};

export type ListForWebInput = {
	type: ContentType;
	page: PageRequestSchema;
	key?: string;
	tags?: string[];
	tagMatchMode?: TagMatchMode;
	sortType?: SortType;
};
export const listForWeb = async (params: ListForWebInput) => {
	const tagMatchMode = params.tagMatchMode ?? 'ALL';
	const where: Prisma.WorkWhereInput = {
		content_type: params.type,
		deleted_at: { equals: null },
		status: Status.Enable,
	};
	if (params.key) {
		where.OR = [
			{ title: { contains: params.key } },
			{ author: { contains: params.key } },
		];
	}
	if (params.tags?.length) {
		const existingTags = await useDB().tag.findMany({
			where: {
				content: { in: params.tags },
				deleted_at: null,
			},
			select: { content: true },
		});
		if (existingTags.length !== params.tags.length) {
			return { list: [], total: 0 };
		}
		const tagFilters = params.tags.map((tagContent) => ({
			workTags: {
				some: {
					tag: { content: tagContent, deleted_at: null },
				},
			},
		}));

		const existingAnd = where.AND ? Array.isArray(where.AND) ? where.AND : [where.AND] : [];
		where.AND = [
			...existingAnd,
			tagMatchMode === 'ANY' ? { OR: tagFilters } : { AND: tagFilters },
		];
	}
	const sortType = params.sortType || 'UPDATE';
	const include = {
		Cover: true,
		workTags: {
			where: { tag: { deleted_at: null } },
			select: { tag: { select: { content: true } } },
		},
	};
	if (sortType === 'UPDATE') {
		const filters = [
			Prisma.sql`w."content_type" = ${params.type}::"ContentType"`,
			Prisma.sql`w."status" = 'Enable'`,
			Prisma.sql`w."deleted_at" IS NULL`,
		];
		if (params.key) {
			const pattern = `%${params.key}%`;
			filters.push(
				Prisma.sql`(w."title" LIKE ${pattern} OR w."author" LIKE ${pattern})`,
			);
		}
		if (params.tags?.length) {
			const tagFilters = params.tags.map(
				(tag) => Prisma.sql`EXISTS (
					SELECT 1
					FROM "WorkTags" wt
					JOIN "Tag" t ON t."id" = wt."tag_id"
					WHERE wt."work_id" = w."id"
						AND t."content" = ${tag}
						AND t."deleted_at" IS NULL
				)`,
			);

			if (tagMatchMode === 'ANY') {
				filters.push(Prisma.sql`(${Prisma.join(tagFilters, ' OR ')})`);
			} else {
				filters.push(...tagFilters);
			}
		}
		const { skip, take } = pagination(params.page);
		// 与 listLastChapterByWorkIDs 一致，取 ID 最新的可见章节；先排序再分页。
		const [orderedWorks, total] = await Promise.all([
			useDB().$queryRaw<Pick<Work, 'id'>[]>(Prisma.sql`
				WITH candidates AS (
					SELECT w."id" FROM "Work" w WHERE ${Prisma.join(filters, ' AND ')}
				)
				SELECT w."id" FROM candidates w
				LEFT JOIN (
					SELECT DISTINCT ON (c."work_id") c."work_id", c."created_at" FROM "Chapter" c
					JOIN candidates candidate ON candidate."id" = c."work_id"
					WHERE c."status" = 'Enable' AND c."deleted_at" IS NULL
					ORDER BY c."work_id", c."id" DESC
				) latest ON latest."work_id" = w."id"
				ORDER BY latest."created_at" DESC NULLS LAST, w."id" DESC
				LIMIT ${take} OFFSET ${skip}
			`),
			useDB().work.count({ where }),
		]);
		if (!orderedWorks.length) return { list: [], total };
		const list = await useDB().work.findMany({
			include,
			where: { ...where, id: { in: orderedWorks.map((item) => item.id) } },
		});
		const order = new Map(orderedWorks.map((item, index) => [item.id, index]));
		list.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
		return { list, total };
	}
	const [list, total] = await Promise.all([
		useDB().work.findMany({
			include,
			where,
			orderBy: { created_at: 'desc' },
			...pagination(params.page),
		}),
		useDB().work.count({ where }),
	]);

	return { list, total };
};

export const detailForWeb = async (id: Work['id']) => {
	return useDB().work.findFirst({
		where: { id, status: Status.Enable, deleted_at: { equals: null } },
		include: {
			Cover: true,
			workTags: {
				where: {
					tag: { deleted_at: null },
				},
				select: {
					tag: {
						select: { content: true },
					},
				},
			},
		},
	});
};

export const deleteWorkAndResource = async (
	workParams: Partial<Pick<Work, 'id'>> & { bizNo?: string },
	coverId: Resource['id'] | null,
) => {
	if (!workParams.bizNo && !workParams.id) {
		throw new Error('查询参数不能全部为空');
	}
	const sql: Prisma.PrismaPromise<unknown>[] = [
		useDB().work.update({
			where: {
				id: workParams.id,
				biz_no: workParams.bizNo,
			},
			data: {
				deleted_at: dayjs().toDate(),
			},
		}),
	];
	if (coverId) {
		sql.push(
			useDB().resource.update({
				where: {
					id: coverId,
				},
				data: {
					status: Status.Disable,
				},
			}),
		);
	}
	return useDB().$transaction(sql);
};

/**
 * 清空指定作品的所有标签绑定
 */
export const clearWorkTags = async (
	workId: number,
	tx: Prisma.TransactionClient = useDB()
) => {
	return tx.workTags.deleteMany({
		where: { work_id: workId },
	});
};

/**
 * 给作品批量绑定新标签
 */
export const batchBindWorkTags = async (
	workId: number,
	tagIds: number[],
	tx: Prisma.TransactionClient = useDB()
) => {
	if (tagIds.length === 0) return { count: 0 };
	const now = new Date();
	return tx.workTags.createMany({
		data: tagIds.map((tagId) => ({
			work_id: workId,
			tag_id: tagId,
			created_at: now,
		})),
		skipDuplicates: true,
	});
};

export type RecommendByTagsInput = {
	workId: number;
	limit: number;
};
export const recommendByTags = async ({
	workId,
	limit,
}: RecommendByTagsInput) => {
	const db = useDB();
	const tags = await db.workTags.findMany({
		where: {
			work_id: workId,
		},
		select: {
			tag_id: true,
		},
	});
	if (!tags.length) return [];
	const tagIds = tags.map((t) => t.tag_id);
	//按标签重合度统计作品
	const similarWorks = await db.workTags.groupBy({
		by: ['work_id'],
		where: {
			tag_id: { in: tagIds },
			work_id: { not: workId },
			work: {
				deleted_at: null,
				status: Status.Enable,
			},
		},
		_count: {
			tag_id: true,
		},
		orderBy: {
			_count: {
				tag_id: 'desc',
			},
		},
		take: limit,
	});
	if (!similarWorks.length) return [];
	const workIds = similarWorks.map((i) => i.work_id)
	const orderMap = new Map(
		similarWorks.map((item, index) => [item.work_id, index]),
	);
	const works = await db.work.findMany({
		where: {
			id: { in: workIds },
		},
		include: {
			Cover: true,
			workTags: {
				where: { tag: { deleted_at: null } },
				select: { tag: { select: { content: true } } },
			},
		},
	});
	works.sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
	return works;
};