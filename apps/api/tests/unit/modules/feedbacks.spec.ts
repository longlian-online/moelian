import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '#infra/errors/app-error.ts';
import { FeedbacksMapper } from '#modules/feedbacks/feedbacks.mapper.ts';
import { FeedbacksService } from '#modules/feedbacks/feedbacks.service.ts';
import { PublicFeedbackSubmitBodySchema } from '@moelian/contracts/public';
import { SqlQueryError } from '@moelian/db';

import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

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

  it('submit 遇到数据库异常时仅保留安全错误码，绝不泄露正文、联系方式或原始 cause', async () => {
    const knownError = new SqlQueryError(
      'Value too long for secret-feedback-content / secret-contact@example.com',
      { sqlState: '22001' },
    );
    const selected = testDb.db.orm.public.Feedback.select('id');
    const createSpy = vi.spyOn(selected, 'create').mockRejectedValueOnce(knownError);
    const selectSpy = vi
      .spyOn(testDb.db.orm.public.Feedback, 'select')
      .mockReturnValueOnce(selected);

    let caught: unknown;
    try {
      await service.submit({
        content: 'secret-feedback-content',
        contact: 'secret-contact@example.com',
      });
    } catch (error: unknown) {
      caught = error;
    } finally {
      selectSpy.mockRestore();
      createSpy.mockRestore();
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(AppError);
    expect((caught as Error).message).toBe('意见反馈保存失败 (22001)');
    expect((caught as Error).cause).toBeUndefined();
    expect(JSON.stringify(caught)).not.toContain('secret-feedback-content');
    expect(JSON.stringify(caught)).not.toContain('secret-contact@example.com');
  });

  it('submit 持久化后，list 支持 q 大小写不敏感检索、hasContact 筛选与 created_at 倒序排序', async () => {
    await testDb.db.orm.public.Feedback.createAndCount([
      {
        content: '希望支持夜间护眼',
        contact: null,
        created_at: new Date('2026-12-01T08:00:00.000Z'),
      },
      {
        content: '建议优化翻页体验',
        contact: 'Reader@Example.com',
        created_at: new Date('2026-12-02T08:00:00.000Z'),
      },
    ]);

    const all = await service.list({ page: 1, limit: 20 });
    expect(all.total).toBe(2);
    expect(all.items[0]?.contact).toBe('Reader@Example.com');
    expect(all.items[1]?.contact).toBeNull();

    const byContactKeyword = await service.list({ page: 1, limit: 20, q: 'reader@example' });
    expect(byContactKeyword.total).toBe(1);
    expect(byContactKeyword.items[0]?.content).toBe('建议优化翻页体验');

    const withContact = await service.list({ page: 1, limit: 20, hasContact: true });
    expect(withContact.total).toBe(1);
    expect(withContact.items[0]?.contact).toBe('Reader@Example.com');

    const anonymousOnly = await service.list({ page: 1, limit: 20, hasContact: false });
    expect(anonymousOnly.total).toBe(1);
    expect(anonymousOnly.items[0]?.content).toBe('希望支持夜间护眼');
  });
});
