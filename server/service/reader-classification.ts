import * as repo from '#server/repository/reader-classification';
import {
  BusinessException,
  CLASSIFICATION_TAG_STALE,
  DATA_NOT_EXISTS,
  REQUEST_ID_CONFLICT,
} from '#server/types/business_exception';
import type {
  AdminWorkClassificationGenreItem,
  AdminWorkReaderClassificationSummaryRes,
  ReaderClassificationSubmitReq,
  ReaderClassificationSubmitRes,
} from '#shared/dto/reader-classification';
import { ErrorMap } from '#shared/errors';
import {
  ENDING_TAG_NAMES,
  isEndingTagName,
  normalizeEndingTagName,
  resolveReaderClassificationScene,
  sceneRequiresEnding,
} from '#shared/readerClassification';

const sameSortedNumbers = (left: ReadonlyArray<number>, right: ReadonlyArray<number>): boolean => {
  if (left.length !== right.length) return false;
  const sortedLeft = left.toSorted((a, b) => a - b);
  const sortedRight = right.toSorted((a, b) => a - b);
  return sortedLeft.every((value, index) => value === sortedRight[index]);
};

const matchesExistingSubmission = (
  existing: repo.StoredClassificationSubmission,
  input: ReaderClassificationSubmitReq,
): boolean =>
  existing.work_id === input.workId &&
  existing.chapter_id === input.chapterId &&
  existing.ending_tag_id === input.endingTagId &&
  sameSortedNumbers(existing.tagIds, input.genreTagIds);

const resolveDuplicateRequest = (
  existing: repo.StoredClassificationSubmission,
  input: ReaderClassificationSubmitReq,
): ReaderClassificationSubmitRes => {
  if (!matchesExistingSubmission(existing, input)) {
    throw new REQUEST_ID_CONFLICT();
  }
  return { scene: existing.scene };
};

export const submitReaderClassification = async (
  input: ReaderClassificationSubmitReq,
): Promise<ReaderClassificationSubmitRes> => {
  // 已成功的幂等重试优先返回原结果，避免作品后续完结或增章导致重试失败。
  const existingBeforeWrite = await repo.findSubmissionByRequestId(input.requestId);
  if (existingBeforeWrite) {
    return resolveDuplicateRequest(existingBeforeWrite, input);
  }

  const work = await repo.findPublishedWorkForClassification(input.workId);
  if (!work) {
    throw new BusinessException(ErrorMap.DATA_NOT_EXISTS.code, '作品不存在或未发布');
  }

  const readableChapters = await repo.listReadableChaptersForClassification(work.id);
  const scene = resolveReaderClassificationScene(
    readableChapters,
    input.chapterId,
    work.serial_status,
  );
  if (!scene) {
    throw new BusinessException(ErrorMap.PARAMS_ERROR.code, '当前章节不支持提交读者分类');
  }

  const requiresEnding = sceneRequiresEnding(scene);
  if (requiresEnding && input.endingTagId === null) {
    if (await repo.hasCompleteActiveEndingTags()) {
      throw new BusinessException(ErrorMap.PARAMS_ERROR.code, '已完结作品末章必须选择结局');
    }
  }
  if (!requiresEnding && input.endingTagId !== null) {
    throw new BusinessException(ErrorMap.PARAMS_ERROR.code, '当前章节不支持提交结局');
  }

  const requestedTagIds = [
    ...input.genreTagIds,
    ...(input.endingTagId !== null ? [input.endingTagId] : []),
  ];
  const activeTags = await repo.findActiveTagsByIds([...new Set(requestedTagIds)]);
  const tagMap = new Map(activeTags.map((tag) => [tag.id, tag]));

  for (const genreTagId of input.genreTagIds) {
    const tag = tagMap.get(genreTagId);
    if (!tag || isEndingTagName(tag.content)) {
      throw new CLASSIFICATION_TAG_STALE();
    }
  }

  if (input.endingTagId !== null) {
    const endingTag = tagMap.get(input.endingTagId);
    if (!endingTag || !isEndingTagName(endingTag.content)) {
      throw new CLASSIFICATION_TAG_STALE();
    }
  }

  const result = await repo.createClassificationSubmission({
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
  const existingAfterConflict = await repo.findSubmissionByRequestId(input.requestId);
  if (!existingAfterConflict) {
    throw new REQUEST_ID_CONFLICT();
  }
  return resolveDuplicateRequest(existingAfterConflict, input);
};

export const getAdminWorkReaderClassificationSummary = async (
  workId: number,
): Promise<AdminWorkReaderClassificationSummaryRes> => {
  const raw = await repo.getWorkClassificationSummaryRaw(workId);
  if (!raw) throw new DATA_NOT_EXISTS();

  const totals = {
    all: 0,
    firstChapter: 0,
    serialLatestChapter: 0,
    completedLastChapter: 0,
  };
  for (const item of raw.sceneCounts) {
    totals.all += item.count;
    if (item.scene === 'FirstChapter') totals.firstChapter += item.count;
    else if (item.scene === 'SerialLatestChapter') totals.serialLatestChapter += item.count;
    else totals.completedLastChapter += item.count;
  }

  const endingCounts = new Map<'HE' | 'BE', number>([
    ['HE', 0],
    ['BE', 0],
  ]);
  for (const row of raw.endingRows) {
    const normalized = normalizeEndingTagName(row.content);
    if (normalized) {
      endingCounts.set(normalized, (endingCounts.get(normalized) ?? 0) + row.count);
    }
  }

  const genreMap = new Map<number, AdminWorkClassificationGenreItem>();
  for (const row of raw.genreRows) {
    let entry = genreMap.get(row.tagId);
    if (!entry) {
      entry = {
        tagId: row.tagId,
        content: row.content,
        deleted: row.deleted,
        total: 0,
        firstChapter: 0,
        serialLatestChapter: 0,
        completedLastChapter: 0,
      };
      genreMap.set(row.tagId, entry);
    }
    entry.total += row.count;
    if (row.scene === 'FirstChapter') entry.firstChapter += row.count;
    else if (row.scene === 'SerialLatestChapter') entry.serialLatestChapter += row.count;
    else entry.completedLastChapter += row.count;
  }

  const genres = [...genreMap.values()].toSorted(
    (left, right) => right.total - left.total || left.tagId - right.tagId,
  );

  return {
    workId: raw.work.id,
    title: raw.work.title,
    serialStatus: raw.work.serial_status,
    officialTags: raw.work.officialTags,
    totals,
    endings: ENDING_TAG_NAMES.map((name) => ({
      content: name,
      count: endingCounts.get(name) ?? 0,
    })),
    genres,
  };
};
