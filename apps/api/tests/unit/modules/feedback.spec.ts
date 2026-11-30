import { describe, expect, it, vi } from 'vitest';

import { PublicFeedbackSubmitBodySchema } from '@moelian/contracts/public';
import { Prisma as PrismaNamespace } from '@moelian/db';

import { FeedbackMapper } from '../../../src/modules/feedback/feedback.mapper.ts';
import type {
  FeedbackRepository,
  FeedbackRow,
} from '../../../src/modules/feedback/feedback.repository.ts';
import { FeedbackService } from '../../../src/modules/feedback/feedback.service.ts';

describe('FeedbackModule 校验、脱敏与列表映射', () => {
  it('按 Unicode 码点计数校验正文 5-1000 字符、禁 NUL 字符，并将空白联系方式归一化为 undefined', () => {
    // 5 个 emoji（UTF-16 长度 10，Unicode 字符数 5）应通过
    const parsed = PublicFeedbackSubmitBodySchema.parse({
      content: '😀😁😂😃😄',
      contact: '   ',
    });
    expect(parsed).toEqual({
      content: '😀😁😂😃😄',
      contact: undefined,
    });

    // 4 个 emoji 不足 5 个字符应失败
    expect(
      PublicFeedbackSubmitBodySchema.safeParse({
        content: '😀😁😂😃',
      }).success,
    ).toBe(false);

    // 含 NUL 字符应失败
    expect(
      PublicFeedbackSubmitBodySchema.safeParse({
        content: '正常反馈内容\0注入',
      }).success,
    ).toBe(false);

    // 联系方式超过 50 字符应失败
    expect(
      PublicFeedbackSubmitBodySchema.safeParse({
        content: '这是一条正常的反馈内容',
        contact: 'a'.repeat(51),
      }).success,
    ).toBe(false);
  });

  it('submit 遇到 Prisma 异常时仅保留安全错误码，绝不泄露正文、联系方式或原始 cause', async () => {
    const knownError = new PrismaNamespace.PrismaClientKnownRequestError(
      'Unique failed for secret-feedback-content / secret-contact@example.com',
      {
        code: 'P2000',
        clientVersion: '7.10.1',
      },
    );
    const repository = {
      create: vi.fn<() => Promise<void>>().mockRejectedValue(knownError),
    } as unknown as FeedbackRepository;
    const service = new FeedbackService(repository, new FeedbackMapper());

    let caught: unknown;
    try {
      await service.submit({
        content: 'secret-feedback-content',
        contact: 'secret-contact@example.com',
      });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: '意见反馈保存失败 (P2000)',
    });
    expect((caught as Error).cause).toBeUndefined();
    expect(JSON.stringify(caught)).not.toContain('secret-feedback-content');
    expect(JSON.stringify(caught)).not.toContain('secret-contact@example.com');
  });

  it('list 返回按分页组装的 { items, total } 与 ISO 创建时间', async () => {
    const createdAt = new Date('2026-11-30T12:00:00.000Z');
    const repository = {
      list: vi
        .fn<() => Promise<{ readonly items: Array<FeedbackRow>; readonly total: number }>>()
        .mockResolvedValue({
          total: 2,
          items: [
            {
              id: 10,
              content: '建议优化翻页体验',
              contact: 'reader@example.com',
              created_at: createdAt,
            },
            { id: 9, content: '希望支持夜间护眼', contact: null, created_at: createdAt },
          ],
        }),
    } as unknown as FeedbackRepository;

    const service = new FeedbackService(repository, new FeedbackMapper());
    const output = await service.list({ page: 1, limit: 20 });

    expect(output).toEqual({
      total: 2,
      items: [
        {
          id: 10,
          content: '建议优化翻页体验',
          contact: 'reader@example.com',
          createdAt: '2026-11-30T12:00:00.000Z',
        },
        {
          id: 9,
          content: '希望支持夜间护眼',
          contact: null,
          createdAt: '2026-11-30T12:00:00.000Z',
        },
      ],
    });
  });
});
