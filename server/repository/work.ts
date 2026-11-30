import dayjs from 'dayjs';

import type { PageRequestSchema } from '#shared/dto';
import type { SortType, TagMatchMode } from '#shared/dto/web/work';
import type { ContentType, Resource, Work } from '~~/generated/prisma/client';
import { Prisma, Status } from '~~/generated/prisma/client';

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
> &
  Partial<Pick<Work, 'group'>>;

export const create = async (data: CreateWorkInput) =>
  useDB().work.create({
    data,
  });

export type CountWorkInput = Pick<Work, 'title'>;
export const count = async (params: CountWorkInput) =>
  useDB().work.count({
    where: {
      title: params.title,
      deleted_at: null,
    },
  });

export interface ListForAdminInput {
  equals?: Partial<
    Pick<Work, 'id' | 'content_type' | 'length_type' | 'status' | 'type_id' | 'serial_status'>
  >;
  like?: Partial<Pick<Work, 'author' | 'title'>>;
  tags?: Array<string>;
  /** 与标签的绑定关系：bound 为 true/false 时按绑定状态过滤，只传 tagId 时仅用于排序 */
  tagBinding?: { tagId: number; bound?: boolean };
  sort?: {
    key: 'id' | 'title' | 'content_type' | 'author' | 'bound';
    order: 'asc' | 'desc';
  };
  pagination: PageRequestSchema;
}
export const listForAdmin = async (params: ListForAdminInput) => {
  const where: Prisma.WorkWhereInput = {
    ...params.equals,
    title: { contains: params.like?.title },
    author: { contains: params.like?.author },
    deleted_at: { equals: null },
  };
  const tagBinding = params.tagBinding;
  if (tagBinding?.bound !== undefined) {
    // 用关系过滤而不是先查 id 列表，未绑定的数量可能很大
    where.workTags = tagBinding.bound
      ? { some: { tag_id: tagBinding.tagId } }
      : { none: { tag_id: tagBinding.tagId } };
  }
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
      workTagCountMap.set(item.work_id, (workTagCountMap.get(item.work_id) ?? 0) + 1);
    });
    const workIds = [...workTagCountMap.entries()]
      .filter(([_, matchedCount]) => matchedCount === tagCount)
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
        orderBy: orderByFor(params.sort, 'id'),
      }),
    ]);
    return { total, list };
  }
  if (params.sort?.key === 'bound' && tagBinding) {
    return listForAdminOrderByBinding({
      where,
      include: includeConfig,
      tagId: tagBinding.tagId,
      order: params.sort.order,
      pagination: params.pagination,
    });
  }
  const [total, list] = await Promise.all([
    useDB().work.count({ where }),
    useDB().work.findMany({
      include: includeConfig,
      where,
      ...pagination(params.pagination),
      orderBy: orderByFor(params.sort, 'id'),
    }),
  ]);
  return { total, list };
};

/** 生成 Prisma 排序条件；未指定排序时沿用「最新在前」 */
const orderByFor = (
  sort: ListForAdminInput['sort'],
  fallbackKey: 'id',
): Array<Prisma.WorkOrderByWithRelationInput> =>
  sort && sort.key !== 'bound'
    ? [{ [sort.key]: sort.order }, { [fallbackKey]: 'desc' }]
    : [{ [fallbackKey]: 'desc' }];

/**
 * 按「是否绑定指定标签」排序。绑定状态不是 Work 的列，Prisma 无法直接排序，
 * 因此把已绑定、未绑定当作两段有序区间，用计数算出当前页落在哪一段。
 */
const listForAdminOrderByBinding = async <TInclude extends Prisma.WorkInclude>(params: {
  where: Prisma.WorkWhereInput;
  include: TInclude;
  tagId: number;
  order: 'asc' | 'desc';
  pagination: PageRequestSchema;
}) => {
  const { skip, take } = pagination(params.pagination);
  const boundWhere: Prisma.WorkWhereInput = {
    ...params.where,
    workTags: { some: { tag_id: params.tagId } },
  };
  const unboundWhere: Prisma.WorkWhereInput = {
    ...params.where,
    workTags: { none: { tag_id: params.tagId } },
  };
  const [boundTotal, unboundTotal] = await Promise.all([
    useDB().work.count({ where: boundWhere }),
    useDB().work.count({ where: unboundWhere }),
  ]);
  const groups =
    params.order === 'asc'
      ? [
          { where: boundWhere, total: boundTotal },
          { where: unboundWhere, total: unboundTotal },
        ]
      : [
          { where: unboundWhere, total: unboundTotal },
          { where: boundWhere, total: boundTotal },
        ];
  const segments: Array<{ where: Prisma.WorkWhereInput; skip: number; take: number }> = [];
  let offset = skip;
  let remaining = take;
  for (const group of groups) {
    if (remaining <= 0) break;
    if (offset >= group.total) {
      offset -= group.total;
      continue;
    }
    const size = Math.min(remaining, group.total - offset);
    segments.push({ where: group.where, skip: offset, take: size });
    offset = 0;
    remaining -= size;
  }
  const pages = await Promise.all(
    segments.map((segment) =>
      useDB().work.findMany({
        include: params.include,
        where: segment.where,
        skip: segment.skip,
        take: segment.take,
        orderBy: { id: 'desc' },
      }),
    ),
  );
  return { total: boundTotal + unboundTotal, list: pages.flat() };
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

export const updateById = async (id: Work['id'], data: UpdateInput) =>
  useDB().work.update({
    where: {
      id,
    },
    data,
  });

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

export const getWorkByID = async (id: Work['id']) =>
  useDB().work.findFirst({
    where: { id },
  });

/** 统计未删除的作品数量，用于校验批量操作的入参 */
export const countValidWorksByIds = async (ids: Array<Work['id']>) => {
  if (ids.length === 0) return 0;
  return useDB().work.count({
    where: { id: { in: ids }, deleted_at: null },
  });
};

export interface ListForWebInput {
  type?: ContentType;
  page: PageRequestSchema;
  key?: string;
  tags?: Array<string>;
  tagMatchMode?: TagMatchMode;
  sortType?: SortType;
}
export const listForWeb = async (params: ListForWebInput) => {
  const tagMatchMode = params.tagMatchMode ?? 'ALL';
  const where: Prisma.WorkWhereInput = {
    ...(params.type ? { content_type: params.type } : {}),
    deleted_at: { equals: null },
    status: Status.Enable,
  };
  if (params.key) {
    where.OR = [
      { title: { contains: params.key, mode: 'insensitive' } },
      { author: { contains: params.key, mode: 'insensitive' } },
      { group: { contains: params.key, mode: 'insensitive' } },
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

    const existingAnd = where.AND ? (Array.isArray(where.AND) ? where.AND : [where.AND]) : [];
    where.AND = [...existingAnd, tagMatchMode === 'ANY' ? { OR: tagFilters } : { AND: tagFilters }];
  }
  const sortType = params.sortType ?? 'UPDATE';
  const include = {
    Cover: true,
    workTags: {
      where: { tag: { deleted_at: null } },
      select: { tag: { select: { content: true } } },
    },
  };
  if (sortType === 'UPDATE') {
    const filters = [Prisma.sql`w."status" = 'Enable'`, Prisma.sql`w."deleted_at" IS NULL`];
    if (params.type) {
      filters.unshift(Prisma.sql`w."content_type" = ${params.type}::"ContentType"`);
    }
    if (params.key) {
      const pattern = `%${params.key}%`;
      filters.push(
        Prisma.sql`(w."title" ILIKE ${pattern} OR w."author" ILIKE ${pattern} OR w."group" ILIKE ${pattern})`,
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
      useDB().$queryRaw<Array<Pick<Work, 'id'>>>(Prisma.sql`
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
    list.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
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

export const detailForWeb = async (id: Work['id']) =>
  useDB().work.findFirst({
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

export const deleteWorkAndResource = async (
  workParams: Pick<Work, 'id'>,
  coverId: Resource['id'] | null,
) => {
  const sql: Array<Prisma.PrismaPromise<unknown>> = [
    useDB().work.update({
      where: {
        id: workParams.id,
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
export const clearWorkTags = async (workId: number, tx: Prisma.TransactionClient = useDB()) =>
  tx.workTags.deleteMany({
    where: { work_id: workId },
  });

/**
 * 给作品批量绑定新标签
 */
export const batchBindWorkTags = async (
  workId: number,
  tagIds: Array<number>,
  tx: Prisma.TransactionClient = useDB(),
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

export interface RecommendByTagsInput {
  workId: number;
  limit: number;
}
export const recommendByTags = async ({ workId, limit }: RecommendByTagsInput) => {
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
  const workIds = similarWorks.map((i) => i.work_id);
  const orderMap = new Map(similarWorks.map((item, index) => [item.work_id, index]));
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
