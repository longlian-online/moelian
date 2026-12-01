import { describe, expect, it, vi } from 'vitest';

import { PublicReaderClassificationSubmitBodySchema } from '@moelian/contracts/public';
import { ReaderClassificationScene, SerialStatus } from '@moelian/db';
import type { Tag } from '@moelian/db';

import type { ChaptersService } from '../../../src/modules/chapters/chapters.service.ts';
import { ReaderClassificationMapper } from '../../../src/modules/reader-classification/reader-classification.mapper.ts';
import type {
  ReaderClassificationRepository,
  StoredClassificationSubmission,
  WorkClassificationSummaryRaw,
} from '../../../src/modules/reader-classification/reader-classification.repository.ts';
import { ReaderClassificationService } from '../../../src/modules/reader-classification/reader-classification.service.ts';
import type { TagsService } from '../../../src/modules/tags/tags.service.ts';

const SAMPLE_UUID = '550e8400-e29b-41d4-a716-446655440000';

const makeTag = (id: number, content: string): Tag => ({
  id,
  content,
  cover_id: null,
  created_at: new Date(),
  updated_at: new Date(),
  deleted_at: null,
});

describe('ReaderClassificationModule 规则校验、幂等冲突与统计聚合', () => {
  it('Schema 去重题材标签、校验 1-3 个数量范围并将 requestId 转为小写 UUID', () => {
    const parsed = PublicReaderClassificationSubmitBodySchema.parse({
      workId: 1,
      chapterId: 10,
      genreTagIds: [2, 2, 3],
      requestId: SAMPLE_UUID.toUpperCase(),
    });
    expect(parsed).toEqual({
      workId: 1,
      chapterId: 10,
      genreTagIds: [2, 3],
      endingTagId: null,
      requestId: SAMPLE_UUID,
    });

    expect(
      PublicReaderClassificationSubmitBodySchema.safeParse({
        workId: 1,
        chapterId: 10,
        genreTagIds: [1, 2, 3, 4],
        requestId: SAMPLE_UUID,
      }).success,
    ).toBe(false);
  });

  it('submit 写入前与并发冲突后双重校验 requestId 幂等，载荷不同抛 REQUEST_ID_CONFLICT', async () => {
    const existing: StoredClassificationSubmission = {
      work_id: 1,
      chapter_id: 10,
      scene: ReaderClassificationScene.FirstChapter,
      ending_tag_id: null,
      tagIds: [2, 3],
    };

    const findSubmissionByRequestId = vi
      .fn<() => Promise<StoredClassificationSubmission | null>>()
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce(existing);
    const repository = {
      findSubmissionByRequestId,
    } as unknown as ReaderClassificationRepository;
    const service = new ReaderClassificationService(
      repository,
      new ReaderClassificationMapper(),
      {} as unknown as ChaptersService,
      {} as unknown as TagsService,
    );

    // 相同载荷（即使顺序不同）幂等返回原 scene
    await expect(
      service.submit({
        workId: 1,
        chapterId: 10,
        genreTagIds: [3, 2],
        endingTagId: null,
        requestId: SAMPLE_UUID,
      }),
    ).resolves.toEqual({ scene: 'FirstChapter' });

    // 不同载荷抛 REQUEST_ID_CONFLICT
    await expect(
      service.submit({
        workId: 1,
        chapterId: 10,
        genreTagIds: [2, 4],
        endingTagId: null,
        requestId: SAMPLE_UUID,
      }),
    ).rejects.toMatchObject({ code: 'REQUEST_ID_CONFLICT' });
  });

  it('submit 校验完结末章结局必填、标签时效与并发 P2002 回查', async () => {
    const findSubmissionByRequestId = vi
      .fn<() => Promise<StoredClassificationSubmission | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        work_id: 1,
        chapter_id: 20,
        scene: ReaderClassificationScene.CompletedLastChapter,
        ending_tag_id: 99,
        tagIds: [5],
      });

    const createClassificationSubmission = vi
      .fn<() => Promise<{ readonly created: false }>>()
      .mockResolvedValue({ created: false });

    const repository = {
      findSubmissionByRequestId,
      findPublishedWorkForClassification: vi
        .fn<() => Promise<{ id: number; serial_status: SerialStatus; content_type: 'Manga' }>>()
        .mockResolvedValue({
          id: 1,
          serial_status: SerialStatus.Completed,
          content_type: 'Manga',
        }),
      createClassificationSubmission,
    } as unknown as ReaderClassificationRepository;

    const chaptersService = {
      listReadableIdsForWork: vi
        .fn<() => Promise<Array<{ id: number }>>>()
        .mockResolvedValue([{ id: 10 }, { id: 20 }]),
    } as unknown as ChaptersService;

    const findActiveTagsByIds = vi
      .fn<() => Promise<Array<Tag>>>()
      .mockResolvedValueOnce([makeTag(5, '奇幻')]) // 缺少 endingTagId=99
      .mockResolvedValueOnce([makeTag(5, '奇幻'), makeTag(99, 'HE')]);
    const tagsService = {
      hasCompleteActiveEndingTags: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
      findActiveTagsByIds,
    } as unknown as TagsService;

    const service = new ReaderClassificationService(
      repository,
      new ReaderClassificationMapper(),
      chaptersService,
      tagsService,
    );

    // 1. 完结作品末章缺少结局 -> BAD_REQUEST
    await expect(
      service.submit({
        workId: 1,
        chapterId: 20,
        genreTagIds: [5],
        endingTagId: null,
        requestId: SAMPLE_UUID,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // 2. 结局标签已下架或缺失 -> CLASSIFICATION_TAG_STALE
    await expect(
      service.submit({
        workId: 1,
        chapterId: 20,
        genreTagIds: [5],
        endingTagId: 99,
        requestId: SAMPLE_UUID,
      }),
    ).rejects.toMatchObject({ code: 'CLASSIFICATION_TAG_STALE' });

    // 3. 并发 P2002 回查一致 -> 幂等返回原 scene
    await expect(
      service.submit({
        workId: 1,
        chapterId: 20,
        genreTagIds: [5],
        endingTagId: 99,
        requestId: SAMPLE_UUID,
      }),
    ).resolves.toEqual({ scene: 'CompletedLastChapter' });
  });

  it('getWorkSummary 聚合三场景总数、HE/BE 结局分布并按总票数倒序排列题材（保留已删标记）', async () => {
    const raw: WorkClassificationSummaryRaw = {
      work: {
        id: 1,
        title: '测试完结作品',
        serial_status: SerialStatus.Completed,
        officialTags: ['校园', 'HE'],
      },
      sceneCounts: [
        { scene: ReaderClassificationScene.FirstChapter, count: 2 },
        { scene: ReaderClassificationScene.CompletedLastChapter, count: 3 },
      ],
      endingTagGroups: [
        { endingTagId: 101, count: 2 },
        { endingTagId: 102, count: 1 },
      ],
      genreRows: [
        {
          tagId: 10,
          content: '悬疑',
          deleted: false,
          scene: ReaderClassificationScene.FirstChapter,
          count: 1,
        },
        {
          tagId: 8,
          content: '已删标签',
          deleted: true,
          scene: ReaderClassificationScene.CompletedLastChapter,
          count: 3,
        },
        {
          tagId: 10,
          content: '悬疑',
          deleted: false,
          scene: ReaderClassificationScene.CompletedLastChapter,
          count: 2,
        },
      ],
    };

    const repository = {
      getWorkClassificationSummaryRaw: vi
        .fn<() => Promise<WorkClassificationSummaryRaw | null>>()
        .mockResolvedValue(raw),
    } as unknown as ReaderClassificationRepository;
    const tagsService = {
      findTagContentsByIds: vi.fn<() => Promise<Map<number, string>>>().mockResolvedValue(
        new Map([
          [101, 'he'],
          [102, 'BE'],
        ]),
      ),
    } as unknown as TagsService;

    const service = new ReaderClassificationService(
      repository,
      new ReaderClassificationMapper(),
      {} as unknown as ChaptersService,
      tagsService,
    );

    const summary = await service.getWorkSummary(1);
    expect(summary).toEqual({
      workId: 1,
      title: '测试完结作品',
      serialStatus: 'Completed',
      officialTags: ['校园', 'HE'],
      totals: {
        all: 5,
        firstChapter: 2,
        serialLatestChapter: 0,
        completedLastChapter: 3,
      },
      endings: [
        { content: 'HE', count: 2 },
        { content: 'BE', count: 1 },
      ],
      genres: [
        // 同为 3 票时按 tagId 升序（8 在 10 前）
        {
          tagId: 8,
          content: '已删标签',
          deleted: true,
          total: 3,
          firstChapter: 0,
          serialLatestChapter: 0,
          completedLastChapter: 3,
        },
        {
          tagId: 10,
          content: '悬疑',
          deleted: false,
          total: 3,
          firstChapter: 1,
          serialLatestChapter: 0,
          completedLastChapter: 2,
        },
      ],
    });
  });
});
