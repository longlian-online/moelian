import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { CdnUrlSigner } from '#infra/storage/cdn-url-signer.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { SitemapService } from '#modules/sitemap/sitemap.service.ts';
import {
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  TagKind,
} from '@moelian/db';

import { createFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('SitemapService（已发布未删除作品附带 Tier 1 封面、过滤空标签并按 updated_at DESC / id ASC）', () => {
  let testDb: PgliteTestDb;
  let service: SitemapService;
  let cdnService: SitemapService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const storage = createFakeStorage();
    service = new SitemapService(testDb.db, new ResourceUrlService(storage));
    const signer = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://storage.moelian.longlian.online',
      authKey: 'sitemap-secret',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });
    cdnService = new SitemapService(testDb.db, new ResourceUrlService(storage, signer));
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('过滤草稿、软删记录与无已发布作品的空标签，并保持稳定排序与无签名 Tier 1 封面', async () => {
    const newerTime = new Date('2026-12-02T00:00:00.000Z');
    const olderTime = new Date('2026-12-01T00:00:00.000Z');

    const mangaCover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/sitemap-manga.webp',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const mangaWork = await testDb.db.work.create({
      data: {
        title: '公开漫画',
        content_type: ContentType.Manga,
        author: '作者甲',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        cover_id: mangaCover.id,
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
    const draftWork = await testDb.db.work.create({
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
    const deletedWork = await testDb.db.work.create({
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
    const submitter = await testDb.db.user.create({
      data: {
        nickname: '投稿作者',
        email: 'submitter-sitemap@example.org',
        password_hash: 'unused-hash-placeholder',
        can_submit: true,
      },
    });
    const submittedWork = await testDb.db.work.create({
      data: {
        title: '读者投稿',
        content_type: ContentType.Novel,
        author: '投稿作者',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        submitter_id: submitter.id,
        updated_at: newerTime,
      },
    });

    const olderTag = await testDb.db.tag.create({
      data: { name: '校园', kind: TagKind.Genre, updated_at: olderTime },
    });
    const newerTag = await testDb.db.tag.create({
      data: { name: 'HE', kind: TagKind.Ending, updated_at: newerTime },
    });
    const draftOnlyTag = await testDb.db.tag.create({
      data: { name: '仅草稿标签', kind: TagKind.Genre, updated_at: newerTime },
    });
    const deletedWorkTag = await testDb.db.tag.create({
      data: { name: '仅软删作品标签', kind: TagKind.Genre, updated_at: newerTime },
    });
    const submissionOnlyTag = await testDb.db.tag.create({
      data: { name: '仅投稿标签', kind: TagKind.Genre, updated_at: newerTime },
    });
    await testDb.db.tag.create({
      data: { name: '空标签', kind: TagKind.Genre, updated_at: newerTime },
    });
    await testDb.db.tag.create({
      data: { name: '已删标签', kind: TagKind.Genre, updated_at: newerTime, deleted_at: newerTime },
    });

    await testDb.db.workTag.createMany({
      data: [
        { work_id: mangaWork.id, tag_id: olderTag.id },
        { work_id: novelWork.id, tag_id: newerTag.id },
        { work_id: draftWork.id, tag_id: draftOnlyTag.id },
        { work_id: deletedWork.id, tag_id: deletedWorkTag.id },
        { work_id: submittedWork.id, tag_id: submissionOnlyTag.id },
      ],
    });

    const sitemap = await service.getPublicSitemap();
    expect(sitemap).toEqual({
      works: [
        {
          id: novelWork.id,
          contentType: ContentType.Novel,
          updatedAt: newerTime.toISOString(),
          coverUrl: null,
        },
        {
          id: mangaWork.id,
          contentType: ContentType.Manga,
          updatedAt: olderTime.toISOString(),
          coverUrl: 'https://cdn.example.com/Cover/sitemap-manga.webp',
        },
      ],
      tags: [
        { id: newerTag.id, updatedAt: newerTime.toISOString() },
        { id: olderTag.id, updatedAt: olderTime.toISOString() },
      ],
    });

    const cdnSitemap = await cdnService.getPublicSitemap();
    const mangaItem = cdnSitemap.works.find((item) => item.id === mangaWork.id);
    expect(mangaItem?.coverUrl).toBe(
      'https://storage.moelian.longlian.online/Cover/sitemap-manga.webp!cover_share',
    );
    expect(mangaItem?.coverUrl).not.toContain('?');
    expect(mangaItem?.coverUrl).not.toContain('token=');
  });
});
