import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { AdminSubmissionListQuery } from '@moelian/contracts/admin';
import { parsePositiveInt32, WorkEntrySchema } from '@moelian/contracts/common';
import type { WorkTagBadge } from '@moelian/contracts/common';
import type {
  Dashboard,
  Preview,
  SubmissionEditBody,
  SubmissionReaderQuery,
} from '@moelian/contracts/user';
import { PublishStatus } from '@moelian/db';
import type { DbClient, Prisma } from '@moelian/db';

import {
  assertSubmission,
  assertValidUserId,
  hasChanges,
  requireSubmitterAccess,
} from './submissions.helper.ts';

const USER_ACCOUNT_SELECT = {
  id: true,
  email: true,
  nickname: true,
  can_submit: true,
  status: true,
} satisfies Prisma.UserSelect;

type UserAccountRow = Prisma.UserGetPayload<{ select: typeof USER_ACCOUNT_SELECT }>;

const formatAccount = (user: UserAccountRow) => ({
  id: user.id,
  email: `${user.email.slice(0, 1)}***${user.email.slice(user.email.lastIndexOf('@'))}`,
  nickname: user.nickname,
  enabled: user.can_submit,
  active: user.status === 'Active',
});

const DASHBOARD_PAGE_SIZE = 20;

const WORK_DASHBOARD_INCLUDE = {
  cover: true,
  pendingCover: true,
  workTags: {
    where: { tag: { deleted_at: null } },
    select: { tag: { select: { id: true, name: true, kind: true } } },
    orderBy: { tag_id: 'asc' as const },
  },
  chapters: {
    where: { deleted_at: null },
    orderBy: { sort_order: 'asc' as const },
    select: {
      id: true,
      title: true,
      status: true,
      word_count: true,
      page_count: true,
      pending_product_id: true,
      pending_word_count: true,
      pending_page_count: true,
      product_id: true,
    },
  },
} satisfies Prisma.WorkInclude;

type DashboardWorkRow = Prisma.WorkGetPayload<{ include: typeof WORK_DASHBOARD_INCLUDE }>;

@Injectable()
export class SubmissionQueryService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly chapters: ChaptersService,
    private readonly urls: ResourceUrlService,
  ) {}

  async preview(input: Preview, actor: number | 'admin') {
    const userId = actor === 'admin' ? undefined : actor;
    if (actor !== 'admin') {
      assertValidUserId(actor);
    }
    const submitterFilter = userId
      ? { id: userId, can_submit: true, status: 'Active' as const, deleted_at: null }
      : undefined;

    if (input.source === 'cover') {
      const work = await this.db.work.findFirst({
        where: {
          id: input.id,
          deleted_at: null,
          submitter_id: userId ?? { not: null },
          submitter: submitterFilter,
        },
        select: { cover: true, pendingCover: true },
      });
      if (!work) throw new AppError('NOT_FOUND');
      const cover = work.pendingCover ?? work.cover;
      const url = this.urls.resolveOptionalUrl(cover, 'cover_lg');
      return url ? [{ type: 'img' as const, url }] : [];
    }

    const chapter = await this.db.chapter.findFirst({
      where: {
        id: input.id,
        deleted_at: null,
        work: {
          deleted_at: null,
          submitter_id: userId ?? { not: null },
          submitter: submitterFilter,
        },
      },
      select: {
        product_id: true,
        pending_product_id: true,
        work: { select: { content_type: true } },
      },
    });
    const productId = chapter?.pending_product_id ?? chapter?.product_id;
    if (!chapter || productId === null || productId === undefined) throw new AppError('NOT_FOUND');
    return this.chapters.previewProduct(productId, chapter.work.content_type);
  }

  listForReader(userId: number, query: SubmissionReaderQuery = {}) {
    assertValidUserId(userId);
    return this.loadDashboard({ ...query, userId });
  }

  listForAdmin(query: AdminSubmissionListQuery) {
    return this.loadDashboard(query);
  }

  async lookupUser(search: string) {
    const userId = parsePositiveInt32(search);
    assertSubmission(userId !== null || search.includes('@'), 'UID 超出范围');
    const user = await this.db.user.findFirst({
      where: {
        deleted_at: null,
        ...(userId ? { id: userId } : { email: search.toLowerCase() }),
      },
      select: USER_ACCOUNT_SELECT,
    });
    return user ? [formatAccount(user)] : [];
  }

  private formatWork(
    work: DashboardWorkRow,
    entry: SubmissionEditBody | null,
    tagsById: Map<number, WorkTagBadge>,
  ): Dashboard['works'][number] {
    return {
      id: work.id,
      contentType: entry?.contentType ?? work.content_type,
      title: entry?.title ?? work.title,
      author: entry?.author ?? work.author,
      description: entry?.description ?? work.description,
      lengthType: entry?.lengthType ?? work.length_type,
      serialStatus: entry?.serialStatus ?? work.serial_status,
      group: entry ? entry.group : work.group,
      tags: entry
        ? entry.tagIds.map((id) => tagsById.get(id)).filter((tag) => tag !== undefined)
        : work.workTags.map(({ tag }) => tag),
      hasChanges: hasChanges(work, work.chapters),
      coverUrl:
        this.urls.resolveOptionalUrl(work.pendingCover ?? work.cover, 'cover_md') ??
        this.urls.resolveOptionalUrl(work.cover, 'cover_sm'),
      status: work.status,
      reviewState: work.review_state,
      reason: work.review_reason ?? work.takedown_reason,
      blocked: work.blocked,
      submittedAt: work.submitted_at?.toISOString() ?? null,
      chapters: work.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        status: chapter.status,
        wordCount: chapter.pending_word_count ?? chapter.word_count,
        pageCount: chapter.pending_page_count ?? chapter.page_count,
        pendingReplace: chapter.pending_product_id !== null,
      })),
    };
  }

  private async loadDashboard(
    scope: (SubmissionReaderQuery & { userId: number }) | AdminSubmissionListQuery,
  ): Promise<Dashboard> {
    const reader = 'userId' in scope ? scope : undefined;
    const userId = reader?.userId;
    const tab = 'tab' in scope ? scope.tab : undefined;
    const result: Dashboard = { accounts: [], works: [], more: false };
    const limit = reader ? 12 : DASHBOARD_PAGE_SIZE;
    const offset = ((scope.page ?? 1) - 1) * limit;
    const paging = { orderBy: { id: 'desc' as const }, take: limit + 1, skip: offset };
    const slicePage = <T>(rows: Array<T>) => {
      if (rows.length <= limit) return rows;
      result.more = true;
      return rows.slice(0, limit);
    };

    if (tab === 'users') {
      const users = await this.db.user.findMany({
        where: { deleted_at: null, can_submit: true },
        select: USER_ACCOUNT_SELECT,
        ...paging,
      });
      result.accounts = slicePage(users).map(formatAccount);
      return result;
    }

    if (userId) {
      const user = await this.db.user.findFirst({
        where: { id: userId, deleted_at: null, status: 'Active' },
        select: { can_submit: true },
      });
      requireSubmitterAccess(user?.can_submit);
    }

    const match = reader?.search
      ? {
          OR: ['title', 'author'].map((field) => ({
            [field]: { contains: reader.search, mode: 'insensitive' as const },
          })),
        }
      : {};

    const where: Prisma.WorkWhereInput = {
      deleted_at: null,
      submitter_id: userId ?? { not: null },
      id: reader?.workId,
      ...match,
    };
    if (tab === 'pending') where.review_state = 'Pending';
    if (tab === 'works')
      where.OR = [
        { status: PublishStatus.Published },
        { taken_down_at: { not: null } },
        { blocked: true },
      ];
    if (tab === 'history') where.reviewed_at = { not: null };

    const works = await this.db.work.findMany({
      where,
      ...paging,
      include: WORK_DASHBOARD_INCLUDE,
    });
    const rows = slicePage(works).map((work) => ({
      work,
      entry: work.pending_entry ? WorkEntrySchema.parse(work.pending_entry) : null,
    }));
    const tagIds = [...new Set(rows.flatMap(({ entry }) => entry?.tagIds ?? []))];
    const tags = tagIds.length
      ? await this.db.tag.findMany({
          where: { id: { in: tagIds }, deleted_at: null },
          select: { id: true, name: true, kind: true },
        })
      : [];
    const tagsById = new Map(tags.map((tag) => [tag.id, tag]));
    result.works = rows.map(({ work, entry }) => this.formatWork(work, entry, tagsById));
    return result;
  }
}
