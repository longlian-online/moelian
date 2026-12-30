import { getOpenAPIMeta } from '@orpc/openapi';
import { describe, expect, it } from 'vitest';

import {
  AdminChapterBatchDeleteBodySchema,
  AdminChapterBatchStatusBodySchema,
  AdminChapterListQuerySchema,
  AdminChapterPreviewOutputSchema,
  AdminChapterPublishAllBodySchema,
  AdminChapterReorderBodySchema,
  AdminChapterStatusMutationOutputSchema,
  AdminChapterUpdateBodySchema,
  AdminChapterUpdateMangaPagesBodySchema,
  adminContract,
  AdminCreateBodySchema,
  AdminListQuerySchema,
  AdminResourceCreateBodySchema,
  AdminWorkApplyTagBodySchema,
  AdminWorkCreateBodySchema,
  AdminWorkDetailSchema,
  AdminWorkListOutputSchema,
  AdminWorkListQuerySchema,
  AdminWorkUpdateBodySchema,
  AdminWorkUpdateStatusBodySchema,
} from '../src/admin';
import {
  AuthAdminSchema,
  AuthChangePasswordBodySchema,
  authContract,
  AuthLoginBodySchema,
  AuthTokenResponseSchema,
  AuthUpdateProfileBodySchema,
} from '../src/auth';
import { WORK_LENGTH_THRESHOLDS } from '../src/common';
import {
  PublicAnalyticsEventBodySchema,
  PublicChapterContentSchema,
  publicContract,
  PublicSitemapOutputSchema,
  PublicTagItemSchema,
  PublicWorkDetailSchema,
  PublicWorkListOutputSchema,
  PublicWorkListQuerySchema,
  PublicWorkPopularQuerySchema,
  PublicWorkRandomOutputSchema,
  PublicWorkRandomQuerySchema,
  PublicWorkRankingOutputSchema,
  PublicWorkRankingQuerySchema,
  PublicWorkSuggestQuerySchema,
  PublicWorkTimelineOutputSchema,
  PublicWorkTimelineQuerySchema,
} from '../src/public';

describe('auth contracts', () => {
  it('声明全部 6 个鉴权契约的路由与业务错误', () => {
    expect(getOpenAPIMeta(authContract.login)).toMatchObject({
      method: 'POST',
      path: '/auth/login',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(authContract.refresh)).toMatchObject({
      method: 'POST',
      path: '/auth/refresh',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(authContract.logout)).toMatchObject({
      method: 'POST',
      path: '/auth/logout',
      successStatus: 204,
    });
    expect(getOpenAPIMeta(authContract.me)).toMatchObject({
      method: 'GET',
      path: '/auth/me',
    });
    expect(getOpenAPIMeta(authContract.updateProfile)).toMatchObject({
      method: 'PATCH',
      path: '/auth/me',
    });
    expect(getOpenAPIMeta(authContract.changePassword)).toMatchObject({
      method: 'PATCH',
      path: '/auth/password',
      successStatus: 204,
    });

    expect(authContract.login['~orpc'].errorMap).toHaveProperty('INVALID_CREDENTIALS');
    expect(authContract.login['~orpc'].errorMap).toHaveProperty('ADMIN_DISABLED');
    expect(authContract.refresh['~orpc'].errorMap).toHaveProperty('ADMIN_DISABLED');
    expect(authContract.me['~orpc'].errorMap).toHaveProperty('ADMIN_DISABLED');
    expect(authContract.updateProfile['~orpc'].errorMap).toHaveProperty('ADMIN_DISABLED');
    expect(authContract.updateProfile['~orpc'].errorMap).toHaveProperty('RESOURCE_INVALID');
    expect(authContract.changePassword['~orpc'].errorMap).toHaveProperty(
      'CURRENT_PASSWORD_INVALID',
    );
    expect(authContract.changePassword['~orpc'].errorMap).toHaveProperty('ADMIN_DISABLED');
  });

  it('校验登录、管理员资料、修改资料与改密 Schema', () => {
    expect(AuthLoginBodySchema.parse({ username: 'a', password: 'legacy-password' })).toEqual({
      username: 'a',
      password: 'legacy-password',
    });
    expect(AuthLoginBodySchema.safeParse({ username: '', password: '123' }).success).toBe(false);
    expect(
      AuthLoginBodySchema.safeParse({ username: 'a'.repeat(19), password: '123' }).success,
    ).toBe(false);

    const admin = AuthAdminSchema.parse({
      id: 1,
      username: 'admin_user',
      nickname: '管理员',
      avatarUrl: null,
    });
    expect(AuthTokenResponseSchema.parse({ accessToken: 'jwt-token', admin })).toEqual({
      accessToken: 'jwt-token',
      admin,
    });

    expect(AuthUpdateProfileBodySchema.parse({ nickname: '  新昵称  ', avatarId: null })).toEqual({
      nickname: '新昵称',
      avatarId: null,
    });
    expect(AuthUpdateProfileBodySchema.parse({ nickname: '新昵称' })).toEqual({
      nickname: '新昵称',
    });
    expect(AuthUpdateProfileBodySchema.safeParse({ nickname: '   ' }).success).toBe(false);

    expect(
      AuthChangePasswordBodySchema.parse({
        currentPassword: 'OldPassword1',
        newPassword: 'Abc123456789012345',
      }),
    ).toEqual({
      currentPassword: 'OldPassword1',
      newPassword: 'Abc123456789012345',
    });
    expect(
      AuthChangePasswordBodySchema.safeParse({ newPassword: 'Abc123456789012345' }).success,
    ).toBe(false);
    expect(
      AuthChangePasswordBodySchema.safeParse({
        currentPassword: 'OldPassword1',
        newPassword: 'weak',
      }).success,
    ).toBe(false);
  });
});

describe('public contracts', () => {
  it('声明 4 个公开作品契约与 sitemap 契约并校准全部公开响应字段', () => {
    expect(getOpenAPIMeta(publicContract.works.list)).toMatchObject({
      method: 'GET',
      path: '/public/works',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.works.popular)).toMatchObject({
      method: 'GET',
      path: '/public/works/popular',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.works.suggest)).toMatchObject({
      method: 'GET',
      path: '/public/works/suggest',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.works.random)).toMatchObject({
      method: 'GET',
      path: '/public/works/random',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.works.timeline)).toMatchObject({
      method: 'GET',
      path: '/public/works/timeline',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.works.rankings)).toMatchObject({
      method: 'GET',
      path: '/public/works/rankings',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.works.get)).toMatchObject({
      method: 'GET',
      path: '/public/works/{id}',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.sitemap.get)).toMatchObject({
      method: 'GET',
      path: '/public/sitemap',
      inputStructure: 'detailed',
    });

    expect(PublicWorkListQuerySchema.parse({})).toEqual({
      page: 1,
      limit: 24,
      sortType: 'UPDATE',
    });
    expect(PublicWorkListQuerySchema.parse({ contentType: 'Manga' })).toEqual({
      page: 1,
      limit: 24,
      contentType: 'Manga',
      sortType: 'UPDATE',
    });
    expect(
      PublicWorkListQuerySchema.parse({
        page: '2',
        limit: '12',
        contentType: 'Novel',
        lengthType: 'Medium',
        serialStatus: 'Completed',
        tags: '校园',
        tagMatchMode: 'ANY',
        sortType: 'PUBLISH',
      }),
    ).toEqual({
      page: 2,
      limit: 12,
      contentType: 'Novel',
      lengthType: 'Medium',
      serialStatus: 'Completed',
      tags: ['校园'],
      tagMatchMode: 'ANY',
      sortType: 'PUBLISH',
    });
    expect(PublicWorkListQuerySchema.safeParse({ contentType: 'Unknown' }).success).toBe(false);
    expect(PublicWorkListQuerySchema.safeParse({ lengthType: 'Unknown' }).success).toBe(false);
    expect(PublicWorkListQuerySchema.safeParse({ serialStatus: 'Unknown' }).success).toBe(false);
    expect(WORK_LENGTH_THRESHOLDS).toEqual({
      manga: { mediumMinPages: 100, longMinPages: 500 },
      novel: { mediumMinWords: 30_000, longMinWords: 120_000 },
    });
    expect(PublicWorkPopularQuerySchema.parse({})).toEqual({ limit: 4 });
    expect(
      PublicWorkPopularQuerySchema.parse({ contentType: 'Manga', excludeId: '10', limit: '8' }),
    ).toEqual({ contentType: 'Manga', excludeId: 10, limit: 8 });
    expect(PublicWorkPopularQuerySchema.safeParse({ limit: 21 }).success).toBe(false);
    expect(PublicWorkSuggestQuerySchema.parse({ key: '  校园  ' })).toEqual({ key: '校园' });
    expect(PublicWorkSuggestQuerySchema.safeParse({ key: '   ' }).success).toBe(false);
    expect(PublicWorkRandomQuerySchema.parse({})).toEqual({});
    expect(PublicWorkRandomQuerySchema.parse({ excludeWorkIds: '12' })).toEqual({
      excludeWorkIds: [12],
    });
    expect(PublicWorkRandomQuerySchema.parse({ excludeWorkIds: ['12', '34'] })).toEqual({
      excludeWorkIds: [12, 34],
    });
    expect(
      PublicWorkRandomQuerySchema.safeParse({
        excludeWorkIds: Array.from({ length: 51 }, (_, i) => i + 1),
      }).success,
    ).toBe(false);
    expect(PublicWorkTimelineQuerySchema.parse({})).toEqual({ days: 7 });
    expect(PublicWorkTimelineQuerySchema.parse({ days: '5' })).toEqual({ days: 5 });
    expect(PublicWorkTimelineQuerySchema.safeParse({ days: 15 }).success).toBe(false);
    expect(PublicWorkRankingQuerySchema.parse({})).toEqual({ period: 'day', limit: 9 });
    expect(
      PublicWorkRankingQuerySchema.parse({ period: 'month', contentType: 'Novel', limit: '12' }),
    ).toEqual({ period: 'month', contentType: 'Novel', limit: 12 });
    expect(PublicWorkRankingQuerySchema.safeParse({ period: 'year' }).success).toBe(false);
    expect(PublicWorkRankingQuerySchema.safeParse({ limit: 51 }).success).toBe(false);

    const summary = {
      id: 10,
      title: '测试作品',
      coverUrl: null,
      author: '作者',
      group: null,
      contentType: 'Manga' as const,
      lengthType: 'Short' as const,
      serialStatus: 'Serializing' as const,
      description: '简介',
      tags: [{ id: 1, name: '校园', kind: 'Genre' as const }],
      publishedChapterCount: 3,
      lastChapterSortOrder: 3,
      lastChapterPublishedAt: '2026-11-29T12:00:00.000Z',
    };
    expect(PublicWorkListOutputSchema.parse({ items: [summary], total: 1 })).toEqual({
      items: [summary],
      total: 1,
    });
    expect(
      PublicWorkListOutputSchema.parse({
        items: [
          {
            ...summary,
            publishedAt: '2026-11-28T10:00:00.000Z',
            updatedAt: '2026-11-29T12:00:00.000Z',
          },
        ],
        total: 1,
      }).items[0],
    ).toMatchObject({
      publishedAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-29T12:00:00.000Z',
    });
    expect(
      PublicWorkDetailSchema.parse({
        ...summary,
        publishedAt: null,
        updatedAt: '2026-11-29T12:00:00.000Z',
        lastChapterTitle: '第三话',
        chapters: [{ id: 101, title: '第一话', sortOrder: 1, pageCount: 24, wordCount: null }],
      }).chapters,
    ).toHaveLength(1);
    expect(
      PublicWorkRandomOutputSchema.parse({
        work: summary,
        firstChapterId: 101,
      }),
    ).toMatchObject({ firstChapterId: 101 });
    expect(
      PublicWorkRandomOutputSchema.parse({
        work: summary,
        firstChapterId: null,
      }).firstChapterId,
    ).toBeNull();
    expect(
      PublicWorkTimelineOutputSchema.parse({
        days: [
          {
            date: '2026-12-28',
            count: 1,
            items: [
              {
                work: summary,
                latestChapterId: 101,
                latestChapterTitle: '第三话',
                latestChapterSortOrder: 3,
                updatedAt: '2026-12-28T12:00:00.000Z',
              },
            ],
          },
        ],
      }).days[0]?.count,
    ).toBe(1);
    expect(
      PublicWorkRankingOutputSchema.parse({
        period: 'week',
        updatedAt: '2026-12-28T13:00:00.000Z',
        items: [{ rank: 1, heatScore: 10550, work: summary }],
      }).items[0],
    ).toMatchObject({ rank: 1, heatScore: 10550 });

    expect(
      PublicChapterContentSchema.parse({
        chapterId: 101,
        contentType: 'Novel',
        pageCount: null,
        wordCount: 3200,
        work: { id: 10, title: '测试作品', author: '作者', serialStatus: 'Serializing' },
        novel: {
          blocks: [
            { type: 'text', content: '第一章正文' },
            { type: 'img', url: 'https://cdn.example.com/pic1.webp' },
            { type: 'img', url: 'https://cdn.example.com/pic2.webp', width: 1080, height: 1520 },
          ],
        },
        chapters: [{ id: 101, title: '第一章', sortOrder: 1, pageCount: null, wordCount: 3200 }],
      }).wordCount,
    ).toBe(3200);

    expect(
      PublicChapterContentSchema.parse({
        chapterId: 102,
        contentType: 'Manga',
        pageCount: 2,
        wordCount: null,
        work: { id: 10, title: '测试漫画', author: '作者', serialStatus: 'Serializing' },
        manga: {
          urls: ['https://cdn.example.com/000001.webp', 'https://cdn.example.com/000002.webp'],
          pages: [
            { url: 'https://cdn.example.com/000001.webp', width: 1200, height: 1700 },
            { url: 'https://cdn.example.com/000002.webp' },
          ],
        },
        chapters: [{ id: 102, title: '第一话', sortOrder: 1, pageCount: 2, wordCount: null }],
      }).manga?.pages,
    ).toHaveLength(2);

    expect(
      PublicSitemapOutputSchema.parse({
        works: [{ id: 10, contentType: 'Manga', updatedAt: '2026-11-29T12:00:00.000Z' }],
        tags: [{ id: 1, updatedAt: '2026-11-29T12:00:00.000Z' }],
      }).works,
    ).toHaveLength(1);
    expect(
      PublicSitemapOutputSchema.parse({
        works: [
          {
            id: 10,
            contentType: 'Manga',
            updatedAt: '2026-11-29T12:00:00.000Z',
            coverUrl: 'https://cdn.example.com/Cover/a.webp!cover_share',
          },
        ],
        tags: [{ id: 1, updatedAt: '2026-11-29T12:00:00.000Z' }],
      }).works[0],
    ).toMatchObject({
      coverUrl: 'https://cdn.example.com/Cover/a.webp!cover_share',
    });

    const legacyPublicTag = PublicTagItemSchema.parse({
      id: 1,
      kind: 'Ending',
      name: 'HE',
      coverUrl: null,
      workTotal: 5,
    });
    expect(legacyPublicTag.name).toBe('HE');
    expect(legacyPublicTag.thumbnailUrl).toBeUndefined();
    expect(
      PublicTagItemSchema.parse({
        id: 2,
        kind: 'Genre',
        name: '校园',
        coverUrl: 'https://cdn.example.com/Cover/tag.webp!tag_md',
        thumbnailUrl: 'https://cdn.example.com/Cover/tag.webp!tag_sm',
        workTotal: 3,
      }).thumbnailUrl,
    ).toBe('https://cdn.example.com/Cover/tag.webp!tag_sm');

    expect(
      PublicAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: '0195d10e-7b23-7a11-8f55-1234567890ab',
        eventCode: 'moelian.novel_quote_share_click',
        workId: 10,
        chapterId: 101,
      }),
    ).toMatchObject({ workId: 10, chapterId: 101 });
  });
});

describe('admin.works, admin.chapters and admin.admins contracts', () => {
  it('声明全部 7 个管理端作品契约的路由、状态码与业务错误', () => {
    expect(getOpenAPIMeta(adminContract.works.list)).toMatchObject({
      method: 'GET',
      path: '/admin/works',
    });
    expect(getOpenAPIMeta(adminContract.works.get)).toMatchObject({
      method: 'GET',
      path: '/admin/works/{id}',
    });
    expect(getOpenAPIMeta(adminContract.works.create)).toMatchObject({
      method: 'POST',
      path: '/admin/works',
      successStatus: 201,
    });
    expect(getOpenAPIMeta(adminContract.works.update)).toMatchObject({
      method: 'PUT',
      path: '/admin/works/{id}',
      successStatus: 204,
    });
    expect(getOpenAPIMeta(adminContract.works.updateStatus)).toMatchObject({
      method: 'PATCH',
      path: '/admin/works/{id}/status',
      successStatus: 204,
    });
    expect(getOpenAPIMeta(adminContract.works.applyTag)).toMatchObject({
      method: 'PATCH',
      path: '/admin/works/{id}/tags/apply',
    });
    expect(getOpenAPIMeta(adminContract.works.delete)).toMatchObject({
      method: 'DELETE',
      path: '/admin/works/{id}',
      successStatus: 204,
    });

    expect(adminContract.works.create['~orpc'].errorMap).toHaveProperty('WORK_TITLE_CONFLICT');
    expect(adminContract.works.create['~orpc'].errorMap).toHaveProperty('MULTIPLE_ENDING_TAGS');
    expect(adminContract.works.create['~orpc'].errorMap).toHaveProperty('RESOURCE_INVALID');
    expect(adminContract.works.update['~orpc'].errorMap).toHaveProperty('WORK_CONTENT_TYPE_LOCKED');
    expect(adminContract.works.updateStatus['~orpc'].errorMap).toHaveProperty(
      'WORK_NO_PUBLISHED_CHAPTERS',
    );
    expect(adminContract.works.applyTag['~orpc'].errorMap).toHaveProperty('TAG_NOT_FOUND');
    expect(adminContract.works.delete['~orpc'].errorMap).toHaveProperty('WORK_HAS_CHAPTERS');
  });

  it('校验管理端作品查询、单步建改书、applyTag 与健康度字段', () => {
    expect(AdminWorkListQuerySchema.parse({})).toEqual({ page: 1, limit: 24 });
    expect(
      AdminWorkListQuerySchema.parse({
        page: '1',
        limit: '24',
        q: '  测试  ',
        tagIds: ['1', '2'],
        hasReadyDraft: 'true',
        sort: 'viewCount',
        order: 'desc',
        boundToTagId: '5',
        boundToTag: 'true',
      }),
    ).toEqual({
      page: 1,
      limit: 24,
      q: '测试',
      tagIds: [1, 2],
      hasReadyDraft: true,
      sort: 'viewCount',
      order: 'desc',
      boundToTagId: 5,
      boundToTag: true,
    });
    expect(AdminWorkListQuerySchema.safeParse({ sortBy: 'id' }).success).toBe(false);
    expect(AdminWorkListQuerySchema.safeParse({ hasClassification: 'true' }).success).toBe(false);

    expect(
      AdminWorkCreateBodySchema.parse({
        title: '新作品',
        contentType: 'Novel',
        author: '作者A',
        group: '   ',
        lengthType: 'Long',
      }),
    ).toEqual({
      title: '新作品',
      contentType: 'Novel',
      author: '作者A',
      group: null,
      description: '',
      lengthType: 'Long',
      serialStatus: 'Serializing',
      tagIds: [],
    });

    expect(
      AdminWorkCreateBodySchema.parse({
        title: '省略篇幅的新作品',
        contentType: 'Manga',
        author: '作者B',
      }),
    ).toEqual({
      title: '省略篇幅的新作品',
      contentType: 'Manga',
      author: '作者B',
      group: null,
      description: '',
      serialStatus: 'Serializing',
      tagIds: [],
    });

    expect(
      AdminWorkUpdateBodySchema.parse({
        title: '新作品',
        contentType: 'Novel',
        author: '作者A',
        group: '  某汉化组  ',
        description: '作品简介',
        serialStatus: 'Completed',
        coverId: null,
        tagIds: [1, 1, 2],
      }),
    ).toMatchObject({
      group: '某汉化组',
      coverId: null,
      tagIds: [1, 2],
    });

    expect(AdminWorkUpdateStatusBodySchema.parse({ status: 'Published' })).toEqual({
      status: 'Published',
    });
    expect(AdminWorkApplyTagBodySchema.parse({ action: 'setEnding', tagId: null })).toEqual({
      action: 'setEnding',
      tagId: null,
    });

    const listItem = {
      id: 1,
      title: '作品一',
      author: '作者一',
      group: null,
      contentType: 'Manga' as const,
      lengthType: 'Medium' as const,
      serialStatus: 'Serializing' as const,
      status: 'Published' as const,
      description: '简介',
      coverUrl: null,
      tags: [{ id: 1, name: '百合', kind: 'Genre' as const }],
      publishedChapterCount: 3,
      totalChapterCount: 4,
      readyDraftChapterCount: 1,
      classificationCount: 8,
      viewCount: 100,
      chapterViewCount: 200,
      publishedAt: '2026-11-29T10:00:00.000Z',
      lastChapterPublishedAt: '2026-11-29T12:00:00.000Z',
      createdAt: '2026-11-29T10:00:00.000Z',
      updatedAt: '2026-11-29T12:00:00.000Z',
    };
    expect(AdminWorkListOutputSchema.parse({ items: [listItem], total: 1 }).total).toBe(1);
    expect(AdminWorkDetailSchema.parse({ ...listItem, coverId: 12 }).coverId).toBe(12);
  });

  it('声明并校验管理端章节 7 端点、管理员与资源契约', () => {
    expect(AdminChapterListQuerySchema.parse({})).toEqual({ order: 'desc' });
    expect(AdminChapterUpdateBodySchema.parse({ title: '  第一话  ' })).toEqual({
      title: '第一话',
    });
    expect(AdminChapterReorderBodySchema.parse({ chapterIds: [2, 1] })).toEqual({
      chapterIds: [2, 1],
    });
    expect(AdminChapterReorderBodySchema.safeParse({ chapterIds: [1, 1] }).success).toBe(false);
    expect(
      AdminChapterBatchStatusBodySchema.parse({
        chapterIds: [1, 1, 2],
        status: 'Published',
        publishWork: true,
      }),
    ).toEqual({ chapterIds: [1, 2], status: 'Published', publishWork: true });
    expect(AdminChapterPublishAllBodySchema.parse({})).toEqual({});
    expect(AdminChapterBatchDeleteBodySchema.parse({ chapterIds: [3, 3] })).toEqual({
      chapterIds: [3],
    });
    expect(
      AdminChapterStatusMutationOutputSchema.parse({
        affectedCount: 2,
        skippedCount: 0,
        workAutoUnpublished: true,
        workStatus: 'Draft',
        lastChapterPublishedAt: null,
        lengthType: 'Short',
      }),
    ).toMatchObject({ workAutoUnpublished: true, lengthType: 'Short' });
    expect(
      AdminChapterPreviewOutputSchema.parse({
        chapterId: 1,
        workId: 2,
        title: '第一章',
        contentType: 'Novel',
        wordCount: 1024,
        blocks: [
          { type: 'text', content: '正文内容' },
          { type: 'img', url: 'https://cdn.example.com/a.webp' },
          {
            type: 'img',
            url: 'https://cdn.example.com/b.webp',
            imageKey: 'placeholder_1',
            width: 1080,
            height: 1520,
          },
        ],
      }).contentType,
    ).toBe('Novel');

    expect(
      AdminChapterPreviewOutputSchema.parse({
        chapterId: 2,
        workId: 2,
        title: '第一话',
        contentType: 'Manga',
        productId: 9,
        pageCount: 1,
        urls: ['https://cdn.example.com/000001.webp'],
        pages: [
          {
            storageName: '000001.webp',
            url: 'https://cdn.example.com/000001.webp',
            size: 1024,
            width: 1200,
            height: 1700,
          },
        ],
      }),
    ).toMatchObject({ contentType: 'Manga', pageCount: 1 });

    expect(
      AdminChapterUpdateMangaPagesBodySchema.safeParse({
        originalProductId: 9,
        resourceId: 10,
        pages: [
          { source: 'existing', storageName: '000001.webp' },
          {
            source: 'uploaded',
            storageName: '000002.webp',
            size: 2048,
            width: 800,
            height: 1200,
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      AdminChapterUpdateMangaPagesBodySchema.safeParse({
        originalProductId: 9,
        resourceId: 10,
        pages: [{ source: 'uploaded', storageName: '000001.webp', size: 2048, width: 800 }],
      }).success,
    ).toBe(false);

    expect(AdminListQuerySchema.parse({})).toEqual({ page: 1, limit: 100 });
    expect(AdminCreateBodySchema.parse({ username: 'editor_a', nickname: '   ' })).toEqual({
      username: 'editor_a',
      nickname: undefined,
    });
    expect(
      AdminResourceCreateBodySchema.parse({ type: 'Cover', ext: '  JPG ', size: 1024 }),
    ).toEqual({ type: 'Cover', ext: 'jpg', size: 1024 });
    expect(
      AdminResourceCreateBodySchema.safeParse({ type: 'Cover', ext: 'gif', size: 1024 }).success,
    ).toBe(false);
    expect(
      AdminResourceCreateBodySchema.safeParse({
        type: 'Cover',
        ext: 'webp',
        size: 10 * 1024 * 1024 + 1,
      }).success,
    ).toBe(false);
  });
});
