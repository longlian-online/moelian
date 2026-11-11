import { Prisma, type Chapter, type Resource } from '_db';
import { Status } from '_db';
import { pick } from 'radash';
import type { PageRequestSchema } from '#shared/dto';
import type { ResourceType, Work } from '../lib/prisma';
import dayjs from 'dayjs';
import { getReservedChapterPriority } from './uploadChapterPriority';
import { RepositoryConflict } from '~/server/types/repository_error';

/** create 的冲突原因，由 service 层翻译成业务异常。 */
export type ChapterCreateConflict =
	| 'WORK_NOT_FOUND'
	| 'TITLE_REPEAT'
	| 'UPLOADING';
export type CreateChapterInput = Pick<
	Chapter,
	'content_type' | 'title' | 'work_id' | 'biz_no'
>;
// 编号与标题校验必须在作品锁内完成，才能和上传批次的预留互斥。
export const create = async (data: CreateChapterInput) =>
	useDB().$transaction(async (tx) => {
		const conflict = (reason: ChapterCreateConflict) =>
			new RepositoryConflict(reason);
		await tx.$queryRaw`SELECT id FROM "Work" WHERE id=${data.work_id} FOR UPDATE`;
		const work = await tx.work.findFirst({
			where: {
				id: data.work_id,
				deleted_at: null,
				content_type: data.content_type,
			},
		});
		if (!work) throw conflict('WORK_NOT_FOUND');
		if (
			await tx.chapter.count({
				where: { work_id: data.work_id, title: data.title, deleted_at: null },
			})
		)
			throw conflict('TITLE_REPEAT');
		const reserved = await tx.uploadBatchChapter.findMany({
			where: {
				chapter_id: null,
				Batch: {
					work_id: data.work_id,
					status: 'Pending',
					expires_at: { gt: new Date() },
				},
			},
		});
		if (reserved.some((c) => c.title === data.title))
			throw conflict('UPLOADING');
		const latest = await tx.chapter.aggregate({
			where: { work_id: data.work_id, deleted_at: null },
			_max: { no: true, priority: true },
		});
		const no = Math.max(latest._max.no ?? 0, ...reserved.map((c) => c.no)) + 1;
		const priority = Math.max(
			latest._max.priority ?? 0,
			...reserved.map(getReservedChapterPriority),
		) + 10;
		return tx.chapter.create({
			data: { ...data, no, priority, status: Status.Disable },
		});
	});

export type UpdateChapterInput = Partial<
	Pick<
		Chapter,
		'content_type' | 'title' | 'no' | 'work_id' | 'status' | 'deleted_at'
	>
>;
export const update = async (id: Chapter['id'], data: UpdateChapterInput) => {
	return useDB().chapter.update({ where: { id }, data });
};

export type UploadContentInput = Pick<Chapter, 'uploader_id' | 'total_page'> & {
	rawContentId: Resource['id'] | null;
	contentId: Resource['id'];
};
export const uploadContent = async (
	id: Chapter['id'],
	data: UploadContentInput,
) => {
	const sql = [
		useDB().chapter.update({
			where: { id },
			data: {
				...pick(data, ['uploader_id', 'total_page']),
				content_id: data.contentId,
			},
		}),
		useDB().resource.update({
			where: { id: data.contentId },
			data: {
				status: Status.Enable,
			},
		}),
	];
	if (data.rawContentId) {
		sql.push(
			useDB().resource.update({
				where: { id: data.rawContentId },
				data: { status: Status.Disable },
			}),
		);
	}

	await useDB().$transaction(sql);
};

export type ListForAdminInput = {
	equals: Partial<Pick<Chapter, 'id' | 'status' | 'work_id' | 'content_type'>>;
	like: Partial<Pick<Chapter, 'title'>>;
	pagination: PageRequestSchema;
};
export const listForAdmin = async (params: ListForAdminInput) => {
	const where: Prisma.ChapterWhereInput = {
		...params.equals,
		deleted_at: {
			equals: null,
		},
		title: {
			contains: params.like.title,
		},
	};

	const [total, list] = await Promise.all([
		useDB().chapter.count({ where }),
		useDB().chapter.findMany({
			where,
			...pagination(params.pagination),
			orderBy: [
				{
					priority: 'desc',
				},
				{
					id: 'desc',
				},
			],
		}),
	]);

	return {
		total,
		list,
	};
};

export const listChapterForIndex = async (params: { workID: Work['id'] }) => {
	return useDB().chapter.findMany({
		where: {
			work_id: params.workID,
			status: Status.Enable,
			deleted_at: { equals: null },
		},
		orderBy: [
			{
				priority: 'asc',
			},
		],
	});
};

export const getById = async (id: Chapter['id']) => {
	return useDB().chapter.findFirst({ where: { id } });
};

export const getEnableById = async (id: Chapter['id']) => {
	return useDB().chapter.findFirst({
		where: { id, status: Status.Enable, deleted_at: { equals: null } },
		include: {
			Work: {
				select: { id: true, title: true, author: true },
			},
		},
	});
};

/**
 * 通过标题获取指定作品的章节
 * @param params 查询参数
 * @returns Chapter
 */
export const getWorkChapterByTitle = async (
	params: Pick<Chapter, 'work_id' | 'title'>,
) => {
	return useDB().chapter.findFirst({
		where: { ...params, deleted_at: { equals: null } },
	});
};

export const getChapterByBizID = async (bizID: Chapter['biz_no']) => {
	return useDB().chapter.findFirst({
		where: { biz_no: bizID },
	});
};

export const getChapterByContentID = async (id: number) => {
	return useDB().chapter.findFirst({
		where: {
			content_id: id,
		},
	});
};

export const count = async (
	params: Partial<Pick<Chapter, 'work_id' | 'title'>>,
) => {
	return useDB().chapter.count({
		where: {
			...params,
			deleted_at: {
				equals: null,
			},
		},
	});
};

export const getLastChapterByWorkID = async (id: Work['id']) => {
	return useDB().chapter.findFirst({
		where: {
			work_id: id,
		},
		orderBy: {
			id: 'desc',
		},
	});
};

export const listLastChapterByWorkIDs = async (ids: Work['id'][]) => {
	return await useDB().$queryRaw<Chapter[]>`
SELECT *
FROM (
        SELECT *, "row_number" () OVER (
                PARTITION BY
                    work_id
                ORDER BY ID DESC
            ) AS rn
        FROM "Chapter"
        WHERE
            "work_id" IN (${Prisma.join(ids)})
            AND "status"='Enable'
            AND "deleted_at" IS NULL
    )
WHERE
    rn = 1
    `;
};

export const getLastChapterByWorkIDs = async (id: Work['id']) => {
	return useDB().chapter.findFirst({
		where: { work_id: id, status: Status.Enable, deleted_at: { equals: null } },
		orderBy: { id: 'desc' },
	});
};

export const deleteChapter = async (
	chapterParams: { bizNo?: string; id?: Work['id'] },
	contentID: Resource['id'] | null,
	productID: Resource['id'] | null,
) => {
	if (!chapterParams.bizNo && !chapterParams.id) {
		throw new Error('查询参数不能全部为空');
	}
	const sql: Prisma.PrismaPromise<unknown>[] = [
		useDB().chapter.update({
			where: {
				id: chapterParams.id,
				biz_no: chapterParams.bizNo,
			},
			data: {
				deleted_at: dayjs().toDate(),
			},
		}),
	];
	// 如果源文件存在，则删除源文件
	if (contentID) {
		sql.push(
			useDB().resource.update({
				where: { id: contentID },
				data: {
					status: Status.Disable,
				},
			}),
		);
	}
	if (productID) {
		sql.push(
			useDB().resource.update({
				where: { id: productID },
				data: {
					status: Status.Disable,
				},
			}),
		);
	}

	return useDB().$transaction(sql);
};

export const contentExtractCompleted = async (
	id: Chapter['id'],
	data: { key: string },
	type: ResourceType,
	oldProductID?: number,
) => {
	return useDB().$transaction(async (tx) => {
		const product = await tx.resource.create({
			data: {
				type,
				key: data.key,
				name: data.key,
				ext: '',
				size: 0,
				status: Status.Enable,
			} as Resource,
		});
		await tx.chapter.update({
			where: { id },
			data: {
				product_id: product.id,
			},
		});

		if (oldProductID) {
			tx.resource.update({
				where: { id: oldProductID },
				data: { status: Status.Disable },
			});
		}
	});
};

/** 更新章节标题和排序，并保护待确认上传批次的标题预留。 */
export const chapterUpdate = async (data: {
	id: number;
	priority: number;
	title: string;
}) =>
	useDB().$transaction(async (tx) => {
		const chapter = await tx.chapter.findUnique({
			where: { id: data.id, deleted_at: null },
			select: { work_id: true },
		});
		if (!chapter) throw new RepositoryConflict('WORK_NOT_FOUND');
		// 与上传批次创建共用作品锁，避免标题检查与写入之间出现新的预留。
		await tx.$queryRaw`SELECT id FROM "Work" WHERE id=${chapter.work_id} FOR UPDATE`;
		// 等锁期间章节可能已改名或删除，以加锁后的状态判断本次是否改名。
		const current = await tx.chapter.findFirst({
			where: { id: data.id, deleted_at: null },
			select: { title: true },
		});
		if (!current) throw new RepositoryConflict('WORK_NOT_FOUND');
		// 仅调整排序时，允许已有章节保留它在替换批次中预留的标题。
		if (current.title !== data.title) {
			const reserved = await tx.uploadBatchChapter.findFirst({
				where: {
					title: data.title,
					chapter_id: null,
					Batch: {
						work_id: chapter.work_id,
						status: 'Pending',
						expires_at: { gt: new Date() },
					},
				},
				select: { id: true },
			});
			if (reserved) throw new RepositoryConflict('UPLOADING');
		}
		return tx.chapter.update({
			where: { id: data.id, deleted_at: null },
			data: { priority: data.priority, title: data.title },
		});
	});

export type PublishAllResult = { published: number; skipped: number };

/** 发布当前作品中已有可读内容的待发布章节，兼容旧小说正文资源。 */
export const publishAllReady = async (
	workId: Work['id'],
): Promise<PublishAllResult | null> => {
	return useDB().$transaction(async (tx) => {
		// 与上传确认共用作品锁，避免章节刚入库时被并行发布操作漏计。
		const works = await tx.$queryRaw<Array<{ id: number }>>`
			SELECT id FROM "Work"
			WHERE id = ${workId} AND deleted_at IS NULL
			FOR UPDATE
		`;
		if (!works.length) return null;

		const where: Prisma.ChapterWhereInput = {
			work_id: workId,
			deleted_at: null,
		};
		const result = await tx.chapter.updateMany({
			where: {
				...where,
				status: Status.Disable,
				OR: [
					{ content_type: 'Manga', product_id: { not: null } },
					{
						content_type: 'Novel',
						OR: [
							{ product_id: { not: null } },
							{ content_id: { not: null } },
						],
					},
				],
			},
			data: { status: Status.Enable },
		});
		const total = await tx.chapter.count({ where });
		return { published: result.count, skipped: total - result.count };
	});
};
