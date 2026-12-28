import { oc } from '@orpc/contract';
import { openapi } from '@orpc/openapi';
import { describe, expect, it } from 'vitest';

import { bodyLimit, collectBoundedJsonRoutes, contract, getBodyLimitMeta } from '../src';

describe('bodyLimit route metadata', () => {
  it('从完整 contract 精确派生全部 43 条受限 JSON 路由及字节上限', () => {
    const routes = collectBoundedJsonRoutes(contract);

    expect(routes).toHaveLength(43);
    expect(routes).toEqual(
      expect.arrayContaining([
        { path: '/user/submissions/works', method: 'POST', maxBytes: 16 * 1024, strict: true },
        {
          path: '/user/submissions/works/{id}',
          method: 'PATCH',
          maxBytes: 16 * 1024,
          strict: true,
        },
        {
          path: '/user/submissions/works/{id}/cover/upload',
          method: 'POST',
          maxBytes: 1024,
          strict: true,
        },
        {
          path: '/user/submissions/works/{id}/cover',
          method: 'POST',
          maxBytes: 1024,
          strict: true,
        },
        {
          path: '/user/submissions/works/{workId}/chapters/uploads',
          method: 'POST',
          maxBytes: 512 * 1024,
          strict: true,
        },
        {
          path: '/user/submissions/works/{workId}/chapters/uploads/{resourceId}/presign',
          method: 'POST',
          maxBytes: 256 * 1024,
          strict: true,
        },
        {
          path: '/user/submissions/works/{workId}/chapters/uploads/{resourceId}/commit',
          method: 'POST',
          maxBytes: 512 * 1024,
          strict: true,
        },
        { path: '/user/submissions/preview', method: 'POST', maxBytes: 1024, strict: true },
        {
          path: '/admin/submissions/users/{id}/access',
          method: 'POST',
          maxBytes: 1024,
          strict: true,
        },
        {
          path: '/admin/submissions/works/{id}/review',
          method: 'POST',
          maxBytes: 4096,
          strict: true,
        },
        {
          path: '/admin/submissions/works/{id}/take-down',
          method: 'POST',
          maxBytes: 4096,
          strict: true,
        },
        { path: '/admin/submissions/preview', method: 'POST', maxBytes: 1024, strict: true },
        { path: '/public/feedbacks', method: 'POST', maxBytes: 16 * 1024, strict: true },
        {
          path: '/public/recommendations/dismiss',
          method: 'POST',
          maxBytes: 8 * 1024,
          strict: true,
        },
        {
          path: '/public/reader-classifications',
          method: 'POST',
          maxBytes: 4 * 1024,
          strict: true,
        },
        { path: '/user/auth/register/check', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/auth/code', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/auth/register', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/auth/login', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/auth/password/reset', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/auth/password/change', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/me', method: 'PATCH', maxBytes: 4 * 1024, strict: true },
        { path: '/user/me/delete', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/avatar/upload', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/avatar/update', method: 'POST', maxBytes: 4 * 1024, strict: true },
        { path: '/user/shelf/batch-remove', method: 'POST', maxBytes: 8 * 1024, strict: true },
        { path: '/user/history/{workId}', method: 'PUT', maxBytes: 2 * 1024, strict: true },
        { path: '/user/history/batch-remove', method: 'POST', maxBytes: 8 * 1024, strict: true },
        {
          path: '/user/recommendations/dismiss',
          method: 'POST',
          maxBytes: 4 * 1024,
          strict: true,
        },
        { path: '/auth/login', method: 'POST', maxBytes: 16 * 1024, strict: true },
        { path: '/auth/password', method: 'PATCH', maxBytes: 16 * 1024, strict: true },
        { path: '/public/analytics/events', method: 'POST', maxBytes: 64 * 1024, strict: true },
        {
          path: '/public/analytics/events/batch',
          method: 'POST',
          maxBytes: 256 * 1024,
          strict: true,
        },
        {
          path: '/admin/works/{workId}/chapters/reorder',
          method: 'PUT',
          maxBytes: 64 * 1024,
          strict: true,
        },
        {
          path: '/admin/chapters/{id}/novel-index',
          method: 'PUT',
          maxBytes: 10 * 1024 * 1024,
          strict: true,
        },
        {
          path: '/admin/chapters/{id}/manga-pages/uploads',
          method: 'POST',
          maxBytes: 256 * 1024,
          strict: true,
        },
        {
          path: '/admin/chapters/{id}/manga-pages',
          method: 'PUT',
          maxBytes: 512 * 1024,
          strict: true,
        },
        {
          path: '/admin/works/{workId}/chapters/uploads',
          method: 'POST',
          maxBytes: 512 * 1024,
          strict: true,
        },
        {
          path: '/admin/works/{workId}/chapters/uploads/{resourceId}/presign',
          method: 'POST',
          maxBytes: 256 * 1024,
          strict: true,
        },
        {
          path: '/admin/works/{workId}/chapters/uploads/{resourceId}/commit',
          method: 'POST',
          maxBytes: 512 * 1024,
          strict: true,
        },
        {
          path: '/admin/recommendations/config',
          method: 'PUT',
          maxBytes: 32 * 1024,
          strict: true,
        },
        {
          path: '/admin/recommendations/preview/feed',
          method: 'POST',
          maxBytes: 32 * 1024,
          strict: true,
        },
        {
          path: '/admin/recommendations/preview/hot',
          method: 'POST',
          maxBytes: 32 * 1024,
          strict: true,
        },
      ]),
    );
    expect(getBodyLimitMeta(contract.auth.login)).toEqual({ maxBytes: 16 * 1024 });
    expect(getBodyLimitMeta(contract.auth.changePassword)).toEqual({ maxBytes: 16 * 1024 });
    expect(getBodyLimitMeta(contract.admin.chapters.reorder)).toEqual({ maxBytes: 64 * 1024 });
    expect(getBodyLimitMeta(contract.admin.chapters.updateNovelIndex)).toEqual({
      maxBytes: 10 * 1024 * 1024,
    });
    expect(getBodyLimitMeta(contract.admin.chapters.initMangaPagesUpload)).toEqual({
      maxBytes: 256 * 1024,
    });
    expect(getBodyLimitMeta(contract.admin.chapters.updateMangaPages)).toEqual({
      maxBytes: 512 * 1024,
    });
    expect(getBodyLimitMeta(contract.admin.chapters.initUpload)).toEqual({
      maxBytes: 512 * 1024,
    });
    expect(getBodyLimitMeta(contract.admin.chapters.presignUpload)).toEqual({
      maxBytes: 256 * 1024,
    });
    expect(getBodyLimitMeta(contract.admin.chapters.commitUpload)).toEqual({
      maxBytes: 512 * 1024,
    });
    expect(getBodyLimitMeta(contract.auth.me)).toBeUndefined();
  });

  it('保留显式 strict: false 配置，并在缺少 OpenAPI 元数据时抛错', () => {
    const validRouter = {
      flexible: oc.meta(
        openapi({ method: 'POST', path: '/flexible' }),
        bodyLimit({ maxBytes: 1024, strict: false }),
      ),
    };
    expect(collectBoundedJsonRoutes(validRouter)).toEqual([
      { path: '/flexible', method: 'POST', maxBytes: 1024, strict: false },
    ]);

    const missingOpenApiRouter = {
      broken: oc.meta(bodyLimit({ maxBytes: 1024 })),
    };
    expect(() => collectBoundedJsonRoutes(missingOpenApiRouter)).toThrow(
      '限流路由契约 broken 缺少 OpenAPI method 或 path 元数据',
    );
  });
});
