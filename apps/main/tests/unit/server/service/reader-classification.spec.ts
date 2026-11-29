import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as repo from '#server/repository/reader-classification';
import {
  getAdminWorkReaderClassificationSummary,
  submitReaderClassification,
} from '#server/service/reader-classification';
import { ErrorMap } from '#shared/errors';

vi.mock('#server/repository/reader-classification', () => ({
  findSubmissionByRequestId: vi.fn<typeof repo.findSubmissionByRequestId>(),
  findPublishedWorkForClassification: vi.fn<typeof repo.findPublishedWorkForClassification>(),
  listReadableChaptersForClassification: vi.fn<typeof repo.listReadableChaptersForClassification>(),
  findActiveTagsByIds: vi.fn<typeof repo.findActiveTagsByIds>(),
  hasCompleteActiveEndingTags: vi.fn<typeof repo.hasCompleteActiveEndingTags>(),
  createClassificationSubmission: vi.fn<typeof repo.createClassificationSubmission>(),
  getWorkClassificationSummaryRaw: vi.fn<typeof repo.getWorkClassificationSummaryRaw>(),
}));

const requestId = '0195f2e0-1234-7abc-8def-1234567890ab';

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(repo.findSubmissionByRequestId).mockResolvedValue(null);
  vi.mocked(repo.hasCompleteActiveEndingTags).mockResolvedValue(true);
});

describe('submitReaderClassification', () => {
  it('允许已完结作品末章提交 2-3 个题材和有效结局', async () => {
    vi.mocked(repo.findPublishedWorkForClassification).mockResolvedValue({
      id: 1,
      serial_status: 'Completed',
      content_type: 'Manga',
    });
    vi.mocked(repo.listReadableChaptersForClassification).mockResolvedValue([
      { id: 10 },
      { id: 20 },
    ]);
    vi.mocked(repo.findActiveTagsByIds).mockResolvedValue([
      { id: 101, content: '校园' },
      { id: 102, content: '古风' },
      { id: 201, content: 'HE' },
    ]);
    vi.mocked(repo.createClassificationSubmission).mockResolvedValue({
      created: true,
      scene: 'CompletedLastChapter',
    });

    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 20,
        genreTagIds: [101, 102],
        endingTagId: 201,
        requestId,
      }),
    ).resolves.toEqual({ scene: 'CompletedLastChapter' });

    expect(repo.createClassificationSubmission).toHaveBeenCalledWith({
      workId: 1,
      chapterId: 20,
      scene: 'CompletedLastChapter',
      genreTagIds: [101, 102],
      endingTagId: 201,
      requestId,
    });
  });

  it('拒绝中间章节提交', async () => {
    vi.mocked(repo.findPublishedWorkForClassification).mockResolvedValue({
      id: 1,
      serial_status: 'Serializing',
      content_type: 'Novel',
    });
    vi.mocked(repo.listReadableChaptersForClassification).mockResolvedValue([
      { id: 10 },
      { id: 20 },
      { id: 30 },
    ]);

    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 20,
        genreTagIds: [101, 102],
        endingTagId: null,
        requestId,
      }),
    ).rejects.toMatchObject({ code: ErrorMap.PARAMS_ERROR.code });
    expect(repo.createClassificationSubmission).not.toHaveBeenCalled();
  });

  it('连载作品末章拒绝附带结局，已完结作品末章拒绝缺少结局', async () => {
    vi.mocked(repo.findPublishedWorkForClassification).mockResolvedValueOnce({
      id: 1,
      serial_status: 'Serializing',
      content_type: 'Manga',
    });
    vi.mocked(repo.listReadableChaptersForClassification).mockResolvedValueOnce([{ id: 10 }]);

    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 10,
        genreTagIds: [101, 102],
        endingTagId: 201,
        requestId,
      }),
    ).rejects.toMatchObject({ code: ErrorMap.PARAMS_ERROR.code });

    vi.mocked(repo.findPublishedWorkForClassification).mockResolvedValueOnce({
      id: 1,
      serial_status: 'Completed',
      content_type: 'Manga',
    });
    vi.mocked(repo.listReadableChaptersForClassification).mockResolvedValueOnce([{ id: 10 }]);

    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 10,
        genreTagIds: [101, 102],
        endingTagId: null,
        requestId,
      }),
    ).rejects.toMatchObject({ code: ErrorMap.PARAMS_ERROR.code });
  });

  it('站内未建齐 HE/BE 时，已完结作品末章允许仅提交题材标签', async () => {
    vi.mocked(repo.hasCompleteActiveEndingTags).mockResolvedValueOnce(false);
    vi.mocked(repo.findPublishedWorkForClassification).mockResolvedValueOnce({
      id: 1,
      serial_status: 'Completed',
      content_type: 'Manga',
    });
    vi.mocked(repo.listReadableChaptersForClassification).mockResolvedValueOnce([{ id: 10 }]);
    vi.mocked(repo.findActiveTagsByIds).mockResolvedValueOnce([{ id: 101, content: '校园' }]);
    vi.mocked(repo.createClassificationSubmission).mockResolvedValueOnce({
      created: true,
      scene: 'CompletedLastChapter',
    });

    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 10,
        genreTagIds: [101],
        endingTagId: null,
        requestId,
      }),
    ).resolves.toEqual({ scene: 'CompletedLastChapter' });
  });

  it('拒绝已删除分类、题材混入 HE/BE 或结局传入题材分类', async () => {
    vi.mocked(repo.findPublishedWorkForClassification).mockResolvedValue({
      id: 1,
      serial_status: 'Completed',
      content_type: 'Novel',
    });
    vi.mocked(repo.listReadableChaptersForClassification).mockResolvedValue([{ id: 10 }]);

    // 题材混入 HE
    vi.mocked(repo.findActiveTagsByIds).mockResolvedValueOnce([
      { id: 101, content: '校园' },
      { id: 201, content: 'HE' },
      { id: 202, content: 'BE' },
    ]);
    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 10,
        genreTagIds: [101, 201],
        endingTagId: 202,
        requestId,
      }),
    ).rejects.toMatchObject({ code: ErrorMap.CLASSIFICATION_TAG_STALE.code });

    // 分类缺失（已删除）
    vi.mocked(repo.findActiveTagsByIds).mockResolvedValueOnce([
      { id: 101, content: '校园' },
      { id: 201, content: 'HE' },
    ]);
    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 10,
        genreTagIds: [101, 999],
        endingTagId: 201,
        requestId,
      }),
    ).rejects.toMatchObject({ code: ErrorMap.CLASSIFICATION_TAG_STALE.code });
  });

  it('相同 requestId 与载荷重试幂等返回原结果，不同载荷返回冲突', async () => {
    vi.mocked(repo.findSubmissionByRequestId).mockResolvedValue({
      work_id: 1,
      chapter_id: 10,
      scene: 'SerialLatestChapter',
      ending_tag_id: null,
      tagIds: [102, 101],
    });

    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 10,
        genreTagIds: [101, 102],
        endingTagId: null,
        requestId,
      }),
    ).resolves.toEqual({ scene: 'SerialLatestChapter' });
    expect(repo.createClassificationSubmission).not.toHaveBeenCalled();

    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 10,
        genreTagIds: [101, 103],
        endingTagId: null,
        requestId,
      }),
    ).rejects.toMatchObject({ code: ErrorMap.REQUEST_ID_CONFLICT.code });
  });

  it('并发写入命中唯一键冲突时回查并按一致载荷返回幂等成功', async () => {
    vi.mocked(repo.findSubmissionByRequestId)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        work_id: 1,
        chapter_id: 10,
        scene: 'FirstChapter',
        ending_tag_id: null,
        tagIds: [101, 102],
      });
    vi.mocked(repo.findPublishedWorkForClassification).mockResolvedValue({
      id: 1,
      serial_status: 'Serializing',
      content_type: 'Manga',
    });
    vi.mocked(repo.listReadableChaptersForClassification).mockResolvedValue([
      { id: 10 },
      { id: 20 },
    ]);
    vi.mocked(repo.findActiveTagsByIds).mockResolvedValue([
      { id: 101, content: '校园' },
      { id: 102, content: '古风' },
    ]);
    vi.mocked(repo.createClassificationSubmission).mockResolvedValue({ created: false });

    await expect(
      submitReaderClassification({
        workId: 1,
        chapterId: 10,
        genreTagIds: [101, 102],
        endingTagId: null,
        requestId,
      }),
    ).resolves.toEqual({ scene: 'FirstChapter' });
  });
});

describe('getAdminWorkReaderClassificationSummary', () => {
  it('按场景分别汇总题材与完结末章结局并按总次数倒序排列', async () => {
    vi.mocked(repo.getWorkClassificationSummaryRaw).mockResolvedValue({
      work: {
        id: 7,
        title: '测试作品',
        serial_status: 'Completed',
        officialTags: ['校园'],
      },
      sceneCounts: [
        { scene: 'FirstChapter', count: 2 },
        { scene: 'SerialLatestChapter', count: 1 },
        { scene: 'CompletedLastChapter', count: 3 },
      ],
      endingRows: [
        { content: 'HE', count: 2 },
        { content: 'BE', count: 1 },
      ],
      genreRows: [
        { tagId: 1, content: '校园', deleted: false, scene: 'FirstChapter', count: 2 },
        { tagId: 1, content: '校园', deleted: false, scene: 'CompletedLastChapter', count: 3 },
        { tagId: 2, content: '古风', deleted: true, scene: 'SerialLatestChapter', count: 1 },
      ],
    });

    await expect(getAdminWorkReaderClassificationSummary(7)).resolves.toEqual({
      workId: 7,
      title: '测试作品',
      serialStatus: 'Completed',
      officialTags: ['校园'],
      totals: {
        all: 6,
        firstChapter: 2,
        serialLatestChapter: 1,
        completedLastChapter: 3,
      },
      endings: [
        { content: 'HE', count: 2 },
        { content: 'BE', count: 1 },
      ],
      genres: [
        {
          tagId: 1,
          content: '校园',
          deleted: false,
          total: 5,
          firstChapter: 2,
          serialLatestChapter: 0,
          completedLastChapter: 3,
        },
        {
          tagId: 2,
          content: '古风',
          deleted: true,
          total: 1,
          firstChapter: 0,
          serialLatestChapter: 1,
          completedLastChapter: 0,
        },
      ],
    });
  });

  it('作品不存在时抛出 DATA_NOT_EXISTS', async () => {
    vi.mocked(repo.getWorkClassificationSummaryRaw).mockResolvedValue(null);
    await expect(getAdminWorkReaderClassificationSummary(999)).rejects.toMatchObject({
      code: ErrorMap.DATA_NOT_EXISTS.code,
    });
  });
});
