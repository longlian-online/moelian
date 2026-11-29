import { describe, expect, it } from 'vitest';

import { ReaderClassificationSubmitReq } from '#shared/dto/reader-classification';
import {
  resolveReaderClassificationScene,
  sceneRequiresEnding,
  splitClassificationTags,
} from '#shared/readerClassification';

describe('splitClassificationTags', () => {
  it('按名称分离 HE/BE 结局候选并保持顺序，其余归为题材候选', () => {
    const result = splitClassificationTags([
      { id: 1, content: '校园' },
      { id: 2, content: ' be ' },
      { id: 3, content: '古风' },
      { id: 4, content: 'HE' },
    ]);

    expect(result.genreTags).toEqual([
      { id: 1, content: '校园' },
      { id: 3, content: '古风' },
    ]);
    expect(result.endingTags).toEqual([
      { id: 4, content: 'HE' },
      { id: 2, content: ' be ' },
    ]);
    expect(result.hasCompleteEndings).toBe(true);
  });

  it('缺少任一结局候选时 hasCompleteEndings 为 false', () => {
    const result = splitClassificationTags([
      { id: 1, content: '校园' },
      { id: 2, content: 'HE' },
    ]);
    expect(result.hasCompleteEndings).toBe(false);
    expect(result.genreTags).toHaveLength(1);
  });
});

describe('resolveReaderClassificationScene', () => {
  const multiChapters = [{ id: 10 }, { id: 20 }, { id: 30 }];

  it('多章连载作品区分首章、中间章和连载末章', () => {
    expect(resolveReaderClassificationScene(multiChapters, 10, 'Serializing')).toBe('FirstChapter');
    expect(resolveReaderClassificationScene(multiChapters, 20, 'Serializing')).toBeNull();
    expect(resolveReaderClassificationScene(multiChapters, 30, 'Serializing')).toBe(
      'SerialLatestChapter',
    );
  });

  it('多章已完结作品首章不采结局，末章采结局', () => {
    expect(resolveReaderClassificationScene(multiChapters, 10, 'Completed')).toBe('FirstChapter');
    expect(resolveReaderClassificationScene(multiChapters, 20, 'Completed')).toBeNull();
    expect(resolveReaderClassificationScene(multiChapters, 30, 'Completed')).toBe(
      'CompletedLastChapter',
    );
    expect(sceneRequiresEnding('FirstChapter')).toBe(false);
    expect(sceneRequiresEnding('SerialLatestChapter')).toBe(false);
    expect(sceneRequiresEnding('CompletedLastChapter')).toBe(true);
  });

  it('单章作品按当前连载状态对应的末章规则处理', () => {
    const singleChapter = [{ id: 99 }];
    expect(resolveReaderClassificationScene(singleChapter, 99, 'Serializing')).toBe(
      'SerialLatestChapter',
    );
    expect(resolveReaderClassificationScene(singleChapter, 99, 'Completed')).toBe(
      'CompletedLastChapter',
    );
  });

  it('不存在于章节列表或缺少状态时返回 null', () => {
    expect(resolveReaderClassificationScene(multiChapters, 999, 'Completed')).toBeNull();
    expect(resolveReaderClassificationScene([], 10, 'Completed')).toBeNull();
    expect(resolveReaderClassificationScene(multiChapters, 10, undefined)).toBeNull();
  });
});

describe('ReaderClassificationSubmitReq', () => {
  const validRequestId = '0195f2e0-1234-7abc-8def-1234567890ab';

  it('去重后允许 1-3 个题材标签并标准化 UUID', () => {
    const parsed = ReaderClassificationSubmitReq.parse({
      workId: 1,
      chapterId: 10,
      genreTagIds: [3, 3],
      requestId: validRequestId.toUpperCase(),
    });
    expect(parsed).toEqual({
      workId: 1,
      chapterId: 10,
      genreTagIds: [3],
      endingTagId: null,
      requestId: validRequestId,
    });
  });

  it.each([
    { workId: 1, chapterId: 10, genreTagIds: [], requestId: validRequestId },
    { workId: 1, chapterId: 10, genreTagIds: [1, 2, 3, 4], requestId: validRequestId },
    { workId: 0, chapterId: 10, genreTagIds: [1, 2], requestId: validRequestId },
    { workId: 1, chapterId: 10, genreTagIds: [1, 2], requestId: 'not-a-uuid' },
    { workId: 1, chapterId: 10, genreTagIds: [1, 2], requestId: validRequestId, extra: true },
  ])('拒绝非法请求载荷 %#', (payload) => {
    expect(ReaderClassificationSubmitReq.safeParse(payload).success).toBe(false);
  });
});
