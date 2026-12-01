import { Injectable } from '@nestjs/common';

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

import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { ChaptersService } from '../chapters/chapters.service.ts';
import { TagsService } from '../tags/tags.service.ts';
import { ReaderClassificationMapper } from './reader-classification.mapper.ts';
import { ReaderClassificationRepository } from './reader-classification.repository.ts';
import type { StoredClassificationSubmission } from './reader-classification.repository.ts';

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
  sameSortedNumbers(existing.tagIds, input.genreTagIds);

const resolveDuplicateRequest = (
  existing: StoredClassificationSubmission,
  input: PublicReaderClassificationSubmitBody,
): PublicReaderClassificationSubmitOutput => {
  if (!matchesExistingSubmission(existing, input)) {
    throw new AppDomainError('REQUEST_ID_CONFLICT');
  }
  return { scene: existing.scene };
};

@Injectable()
export class ReaderClassificationService {
  constructor(
    private readonly repository: ReaderClassificationRepository,
    private readonly mapper: ReaderClassificationMapper,
    private readonly chaptersService: ChaptersService,
    private readonly tagsService: TagsService,
  ) {}

  async submit(
    input: PublicReaderClassificationSubmitBody,
  ): Promise<PublicReaderClassificationSubmitOutput> {
    // 已成功的幂等重试优先返回原结果，避免作品后续完结或增章导致重试失败。
    const existingBeforeWrite = await this.repository.findSubmissionByRequestId(input.requestId);
    if (existingBeforeWrite) {
      return resolveDuplicateRequest(existingBeforeWrite, input);
    }

    const work = await this.repository.findPublishedWorkForClassification(input.workId);
    if (!work) {
      throw new AppDomainError('NOT_FOUND', '作品不存在或未发布');
    }

    const readableChapters = await this.chaptersService.listReadableIdsForWork(work.id);
    const scene = resolveReaderClassificationScene(
      readableChapters,
      input.chapterId,
      work.serial_status,
    );
    if (!scene) {
      throw new AppDomainError('BAD_REQUEST', '当前章节不支持提交读者分类');
    }

    const requiresEnding = sceneRequiresEnding(scene);
    if (requiresEnding && input.endingTagId === null) {
      if (await this.tagsService.hasCompleteActiveEndingTags()) {
        throw new AppDomainError('BAD_REQUEST', '已完结作品末章必须选择结局');
      }
    }
    if (!requiresEnding && input.endingTagId !== null) {
      throw new AppDomainError('BAD_REQUEST', '当前章节不支持提交结局');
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
        throw new AppDomainError('CLASSIFICATION_TAG_STALE');
      }
    }

    if (input.endingTagId !== null) {
      const endingTag = tagMap.get(input.endingTagId);
      if (!endingTag || !isEndingTagName(endingTag.content)) {
        throw new AppDomainError('CLASSIFICATION_TAG_STALE');
      }
    }

    const result = await this.repository.createClassificationSubmission({
      workId: work.id,
      chapterId: input.chapterId,
      scene,
      genreTagIds: input.genreTagIds,
      endingTagId: input.endingTagId,
      requestId: input.requestId,
    });

    if (result.created) {
      return { scene: result.scene };
    }

    // 并发重试撞到 request_id 唯一键时，回查已提交记录并校验载荷是否一致。
    const existingAfterConflict = await this.repository.findSubmissionByRequestId(input.requestId);
    if (!existingAfterConflict) {
      throw new AppDomainError('REQUEST_ID_CONFLICT');
    }
    return resolveDuplicateRequest(existingAfterConflict, input);
  }

  async getWorkSummary(workId: number): Promise<AdminWorkReaderClassificationSummaryOutput> {
    const raw = await this.repository.getWorkClassificationSummaryRaw(workId);
    if (!raw) {
      throw new AppDomainError('NOT_FOUND', '作品不存在');
    }
    const endingTagContents = await this.tagsService.findTagContentsByIds(
      raw.endingTagGroups.map((group) => group.endingTagId),
    );
    return this.mapper.toAdminSummaryOutput(raw, endingTagContents);
  }
}
