import dayjs from 'dayjs';

import type { PageRequestSchema } from '#shared/dto';
import type { Prisma, Resource, Tag } from '_db';
import { Status } from '_db';
import { pagination, useDB } from '~/server/utils/db';

export interface ListForAdminInput {
  equals: Partial<Pick<Tag, 'id'>>;
  like: Partial<Pick<Tag, 'content'>>;
  pagination: PageRequestSchema;
}
export type CreateTagInput = Pick<Tag, 'content'> & {
  cover_id?: number | null;
};
export type UpdateTagInput = Partial<Pick<Tag, 'content'>> & {
  rawCoverID?: number;
  cover_id?: number | null;
};

/**
 * 标签分页列表查询
 */
export const listForAdmin = async (params: ListForAdminInput) => {
  const where: Prisma.TagWhereInput = {
    ...params.equals,
    content: params.like.content ? { contains: params.like.content } : undefined,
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

  const sql: Array<Prisma.PrismaPromise<unknown>> = [
    useDB().tag.create({
      data: {
        content: data.content,
        cover_id: data.cover_id ?? null,
        created_at: now,
        updated_at: now,
      },
    }),
  ];

  if (typeof data.cover_id === 'number') {
    sql.push(
      useDB().resource.update({
        where: { id: data.cover_id },
        data: {
          status: Status.Enable,
        },
      }),
    );
  }

  return useDB().$transaction(sql);
};

/**
 * 修改标签(名称/封面)
 */
export const update = async (id: Tag['id'], data: UpdateTagInput) => {
  const { rawCoverID, ...tagData } = data;
  const sql: Array<Prisma.PrismaPromise<unknown>> = [
    useDB().tag.update({
      where: { id },
      data: {
        ...tagData,
        updated_at: dayjs().toDate(),
      },
    }),
  ];
  if (typeof data.cover_id === 'number') {
    sql.push(
      useDB().resource.update({
        where: { id: data.cover_id },
        data: {
          status: Status.Enable,
        },
      }),
    );
  }
  if (rawCoverID) {
    sql.push(
      useDB().resource.update({
        where: { id: rawCoverID },
        data: {
          status: Status.Disable,
        },
      }),
    );
  }

  return useDB().$transaction(sql);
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

export const deleteTagWithResource = async (id: Tag['id'], coverId: Resource['id'] | null) => {
  const sql: Array<Prisma.PrismaPromise<unknown>> = [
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
 * 查询标签是否被作品绑定
 */
export const countTagBindWork = async (id: Tag['id']) => {
  return useDB().workTags.count({
    where: {
      tag_id: id,
      tag: { deleted_at: null },
    },
  });
};
/**
 * 校验标签
 */
export const countValidTagsByIds = async (ids: Array<number>) => {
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
  workIds: Array<number>,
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
  workIds: Array<number>,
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
            status: 'Enable',
          },
        },
        select: { id: true },
      },
    },
    orderBy: [{ id: 'desc' }],
  });
};
