import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SitemapService } from '#modules/sitemap/sitemap.service.ts';
import { ContentType, LengthType, PublishStatus, SerialStatus, TagKind } from '@moelian/db';

import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('SitemapService（仅返回已发布未删除作品与未删除标签，按 updated_at DESC / id ASC）', () => {
  let testDb: PgliteTestDb;
  let service: SitemapService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    service = new SitemapService(testDb.db);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('过滤草稿与软删记录并保持稳定排序', async () => {
    const newerTime = new Date('2026-12-02T00:00:00.000Z');
    const olderTime = new Date('2026-12-01T00:00:00.000Z');

    const mangaWork = await testDb.db.work.create({
      data: {
        title: '公开漫画',
        content_type: ContentType.Manga,
        author: '作者甲',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        updated_at: olderTime,
      },
    });
    const novelWork = await testDb.db.work.create({
      data: {
        title: '公开小说',
        content_type: ContentType.Novel,
        author: '作者乙',
        description: '',
        length_type: LengthType.Long,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
        updated_at: newerTime,
      },
    });
    await testDb.db.work.create({
      data: {
        title: '草稿作品',
        content_type: ContentType.Manga,
        author: '作者丙',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
        updated_at: newerTime,
      },
    });
    await testDb.db.work.create({
      data: {
        title: '软删作品',
        content_type: ContentType.Manga,
        author: '作者丁',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        updated_at: newerTime,
        deleted_at: newerTime,
      },
    });

    const olderTag = await testDb.db.tag.create({
      data: { name: '校园', kind: TagKind.Genre, updated_at: olderTime },
    });
    const newerTag = await testDb.db.tag.create({
      data: { name: 'HE', kind: TagKind.Ending, updated_at: newerTime },
    });
    await testDb.db.tag.create({
      data: { name: '已删标签', kind: TagKind.Genre, updated_at: newerTime, deleted_at: newerTime },
    });

    const sitemap = await service.getPublicSitemap();
    expect(sitemap).toEqual({
      works: [
        { id: novelWork.id, contentType: ContentType.Novel, updatedAt: newerTime.toISOString() },
        { id: mangaWork.id, contentType: ContentType.Manga, updatedAt: olderTime.toISOString() },
      ],
      tags: [
        { id: newerTag.id, updatedAt: newerTime.toISOString() },
        { id: olderTag.id, updatedAt: olderTime.toISOString() },
      ],
    });
  });
});
