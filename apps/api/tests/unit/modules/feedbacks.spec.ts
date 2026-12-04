import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PublicFeedbackSubmitBodySchema } from '@moelian/contracts/public';
import { Prisma as PrismaNamespace } from '@moelian/db';

import { AppError } from '../../../src/infra/errors/app-error.ts';
import { FeedbacksMapper } from '../../../src/modules/feedbacks/feedbacks.mapper.ts';
import { FeedbacksService } from '../../../src/modules/feedbacks/feedbacks.service.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('FeedbacksModule 校验、脱敏与真实库读写', () => {
  let testDb: PgliteTestDb;
  let service: FeedbacksService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    service = new FeedbacksService(testDb.db, new FeedbacksMapper());
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('按 Unicode 码点计数校验正文 5-1000 字符、禁 NUL 字符，并将空白联系方式归一化为 undefined', () => {
    const parsed = PublicFeedbackSubmitBodySchema.parse({
      content: '😀😁😂😃😄',
      contact: '   ',
    });
    expect(parsed).toEqual({
      content: '😀😁😂😃😄',
      contact: undefined,
    });

    expect(
      PublicFeedbackSubmitBodySchema.safeParse({
        content: '😀😁😂😃',
      }).success,
    ).toBe(false);

    expect(
      PublicFeedbackSubmitBodySchema.safeParse({
        content: '正常反馈内容\0注入',
      }).success,
    ).toBe(false);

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
    const createSpy = vi.spyOn(testDb.db.feedback, 'create').mockRejectedValueOnce(knownError);

    let caught: unknown;
    try {
      await service.submit({
        content: 'secret-feedback-content',
        contact: 'secret-contact@example.com',
      });
    } catch (error: unknown) {
      caught = error;
    } finally {
      createSpy.mockRestore();
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(AppError);
    expect((caught as Error).message).toBe('意见反馈保存失败 (P2000)');
    expect((caught as Error).cause).toBeUndefined();
    expect(JSON.stringify(caught)).not.toContain('secret-feedback-content');
    expect(JSON.stringify(caught)).not.toContain('secret-contact@example.com');
  });

  it('submit 持久化后，list 按 ID 倒序分页返回 { items, total } 与 ISO 创建时间', async () => {
    await service.submit({ content: '希望支持夜间护眼', contact: undefined });
    await service.submit({ content: '建议优化翻页体验', contact: 'reader@example.com' });

    const output = await service.list({ page: 1, limit: 20 });

    expect(output.total).toBe(2);
    expect(output.items).toHaveLength(2);
    expect(output.items[0]).toMatchObject({
      content: '建议优化翻页体验',
      contact: 'reader@example.com',
    });
    expect(output.items[1]).toMatchObject({
      content: '希望支持夜间护眼',
      contact: null,
    });
    expect(Number.isNaN(Date.parse(output.items[0]?.createdAt ?? ''))).toBe(false);
  });
});
