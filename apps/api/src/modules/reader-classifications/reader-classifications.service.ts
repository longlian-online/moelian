import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import type { AdminWorkReaderClassificationSummaryOutput } from '@moelian/contracts/admin';
import {
  isEndingTagName,
  resolveReaderClassificationScene,
  sceneRequiresEnding,
} from '@moelian/contracts/common';
import type {
  PublicReaderClassificationSubmitBody,
  PublicReaderClassificationSubmitOutput,
} from '@moelian/contracts/public';
import { isUniqueConstraintError, ReaderClassificationScene, Status } from '@moelian/db';
import type { DbClient, Prisma } from '@moelian/db';

import {
  ReaderClassificationsMapper,
  WORK_CLASSIFICATION_SUMMARY_SELECT,
} from './reader-classifications.mapper.ts';
import type { GenreSummarySqlRow } from './reader-classifications.mapper.ts';

const SUBMISSION_WITH_TAGS_SELECT = {
  work_id: true,
  chapter_id: true,
  scene: true,
  ending_tag_id: true,
  Tags: { select: { tag_id: true } },
} satisfies Prisma.ReaderClassificationSubmissionSelect;

type StoredClassificationSubmission = Prisma.ReaderClassificationSubmissionGetPayload<{
  select: typeof SUBMISSION_WITH_TAGS_SELECT;
}>;

const sameSortedNumbers = (left: ReadonlyArray<number>, right: ReadonlyArray<number>): boolean => {
  if (left.length !== right.length) return false;
  const sortedLeft = left.toSorted((a, b) => a - b);
  const sortedRight = right.toSorted((a, b) => a - b);
  return sortedLeft.every((value, index) => value === sortedRight[index]);
};

const matchesExistingSubmission = (
  existing: StoredClassificationSubmission,
  input: PublicReaderClassificationSubmitBody,
): boolean =>
  existing.work_id === input.workId &&
  existing.chapter_id === input.chapterId &&
  existing.ending_tag_id === input.endingTagId &&
  sameSortedNumbers(
    existing.Tags.map((item) => item.tag_id),
    input.genreTagIds,
  );

const resolveDuplicateRequest = (
  existing: StoredClassificationSubmission,
  input: PublicReaderClassificationSubmitBody,
): PublicReaderClassificationSubmitOutput => {
  if (!matchesExistingSubmission(existing, input)) {
    throw new AppError('REQUEST_ID_CONFLICT');
  }
  return { scene: existing.scene };
};

@Injectable()
export class ReaderClassificationsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: ReaderClassificationsMapper,
    private readonly chaptersService: ChaptersService,
    private readonly tagsService: TagsService,
  ) {}

  async submit(
    input: PublicReaderClassificationSubmitBody,
  ): Promise<PublicReaderClassificationSubmitOutput> {
    // 已成功的幂等重试优先返回原结果，避免作品后续完结或增章导致重试失败。
    const existingBeforeWrite = await this.findSubmissionByRequestId(input.requestId);
    if (existingBeforeWrite) {
      return resolveDuplicateRequest(existingBeforeWrite, input);
    }

    const work = await this.db.work.findFirst({
      where: { id: input.workId, status: Status.Enable, deleted_at: null },
      select: { id: true, serial_status: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在或未发布');
    }

    const readableChapters = await this.chaptersService.listReadableIdsForWork(work.id);
    const scene = resolveReaderClassificationScene(
      readableChapters,
      input.chapterId,
      work.serial_status,
    );
    if (!scene) {
      throw new AppError('BAD_REQUEST', '当前章节不支持提交读者分类');
    }

    const requiresEnding = sceneRequiresEnding(scene);
    if (requiresEnding && input.endingTagId === null) {
      if (await this.tagsService.hasCompleteActiveEndingTags()) {
        throw new AppError('BAD_REQUEST', '已完结作品末章必须选择结局');
      }
    }
    if (!requiresEnding && input.endingTagId !== null) {
      throw new AppError('BAD_REQUEST', '当前章节不支持提交结局');
    }

    const requestedTagIds = [
      ...input.genreTagIds,
      ...(input.endingTagId !== null ? [input.endingTagId] : []),
    ];
    const activeTags = await this.tagsService.findActiveTagsByIds([...new Set(requestedTagIds)]);
    const tagMap = new Map(activeTags.map((tag) => [tag.id, tag]));

    for (const genreTagId of input.genreTagIds) {
      const tag = tagMap.get(genreTagId);
      if (!tag || isEndingTagName(tag.content)) {
        throw new AppError('CLASSIFICATION_TAG_STALE');
      }
    }

    if (input.endingTagId !== null) {
      const endingTag = tagMap.get(input.endingTagId);
      if (!endingTag || !isEndingTagName(endingTag.content)) {
        throw new AppError('CLASSIFICATION_TAG_STALE');
      }
    }

    try {
      const created = await this.db.readerClassificationSubmission.create({
        data: {
          work_id: work.id,
          chapter_id: input.chapterId,
          scene,
          ending_tag_id: input.endingTagId,
          request_id: input.requestId,
          Tags: {
            create: input.genreTagIds.map((tagId) => ({ tag_id: tagId })),
          },
        },
        select: { scene: true },
      });
      return { scene: created.scene };
    } catch (error: unknown) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }
    }

    const existingAfterConflict = await this.findSubmissionByRequestId(input.requestId);
    if (!existingAfterConflict) {
      throw new AppError('REQUEST_ID_CONFLICT');
    }
    return resolveDuplicateRequest(existingAfterConflict, input);
  }

  async getWorkSummary(workId: number): Promise<AdminWorkReaderClassificationSummaryOutput> {
    const work = await this.db.work.findFirst({
      where: { id: workId, deleted_at: null },
      select: WORK_CLASSIFICATION_SUMMARY_SELECT,
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在');
    }

    const [sceneGroups, endingGroups, genreRows] = await Promise.all([
      this.db.readerClassificationSubmission.groupBy({
        by: ['scene'],
        where: { work_id: workId },
        _count: { _all: true },
      }),
      this.db.readerClassificationSubmission.groupBy({
        by: ['ending_tag_id'],
        where: {
          work_id: workId,
          scene: ReaderClassificationScene.CompletedLastChapter,
          ending_tag_id: { not: null },
        },
        _count: { _all: true },
      }),
      this.db.$queryRaw<Array<GenreSummarySqlRow>>`
        SELECT
          t."id" AS tag_id,
          t."content" AS content,
          t."deleted_at" AS deleted_at,
          s."scene" AS scene,
          COUNT(*)::int AS count
        FROM "ReaderClassificationSubmissionTag" st
        JOIN "ReaderClassificationSubmission" s ON s."id" = st."submission_id"
        JOIN "Tag" t ON t."id" = st."tag_id"
        WHERE s."work_id" = ${workId}
        GROUP BY t."id", t."content", t."deleted_at", s."scene"
      `,
    ]);

    const endingTagGroups = endingGroups.flatMap((group) =>
      group.ending_tag_id !== null
        ? [{ endingTagId: group.ending_tag_id, count: group._count._all }]
        : [],
    );
    const endingTagContents = await this.tagsService.findTagContentsByIds(
      endingTagGroups.map((group) => group.endingTagId),
    );

    return this.mapper.toAdminSummaryOutput(
      { work, sceneGroups, endingTagGroups, genreRows },
      endingTagContents,
    );
  }

  private async findSubmissionByRequestId(
    requestId: string,
  ): Promise<StoredClassificationSubmission | null> {
    return this.db.readerClassificationSubmission.findUnique({
      where: { request_id: requestId },
      select: SUBMISSION_WITH_TAGS_SELECT,
    });
  }
}
