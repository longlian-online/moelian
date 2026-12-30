import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod';
import { describe, expect, it } from 'vitest';

import { contract, ERROR_STATUS_MAP, USER_SESSION_COOKIE } from '../src';

type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';
const HTTP_METHODS: Array<HttpMethod> = ['get', 'post', 'put', 'patch', 'delete'];

const EXPECTED_OPERATIONS: Array<[`/${string}`, HttpMethod]> = [
  ['/auth/login', 'post'],
  ['/auth/refresh', 'post'],
  ['/auth/logout', 'post'],
  ['/auth/me', 'get'],
  ['/auth/me', 'patch'],
  ['/auth/password', 'patch'],
  ['/public/works', 'get'],
  ['/public/works/popular', 'get'],
  ['/public/works/suggest', 'get'],
  ['/public/works/random', 'get'],
  ['/public/works/timeline', 'get'],
  ['/public/works/rankings', 'get'],
  ['/public/works/{id}', 'get'],
  ['/public/chapters/{id}/content', 'get'],
  ['/public/featured', 'get'],
  ['/public/sitemap', 'get'],
  ['/public/tags', 'get'],
  ['/public/analytics/events', 'post'],
  ['/public/analytics/events/batch', 'post'],
  ['/public/feedbacks', 'post'],
  ['/public/reader-classifications', 'post'],
  ['/public/recommendations/feed', 'get'],
  ['/public/recommendations/dismiss', 'post'],
  ['/user/auth/register/check', 'post'],
  ['/user/auth/code', 'post'],
  ['/user/auth/register', 'post'],
  ['/user/auth/login', 'post'],
  ['/user/auth/session', 'get'],
  ['/user/auth/logout', 'post'],
  ['/user/auth/password/reset', 'post'],
  ['/user/auth/password/change', 'post'],
  ['/user/me', 'get'],
  ['/user/me', 'patch'],
  ['/user/me/delete', 'post'],
  ['/user/avatar/upload', 'post'],
  ['/user/avatar/update', 'post'],
  ['/user/shelf', 'get'],
  ['/user/shelf/{workId}', 'put'],
  ['/user/shelf/{workId}', 'delete'],
  ['/user/shelf/batch-remove', 'post'],
  ['/user/works/{workId}/state', 'get'],
  ['/user/history', 'get'],
  ['/user/history/{workId}', 'put'],
  ['/user/history/batch-remove', 'post'],
  ['/user/recommendations/feed', 'get'],
  ['/user/recommendations/dismiss', 'post'],
  ['/admin/admins', 'get'],
  ['/admin/admins', 'post'],
  ['/admin/admins/{id}', 'patch'],
  ['/admin/admins/{id}/status', 'patch'],
  ['/admin/admins/{id}/reset-password', 'post'],
  ['/admin/admins/{id}', 'delete'],
  ['/admin/analytics/overview', 'get'],
  ['/admin/analytics/pulse', 'get'],
  ['/admin/analytics/works', 'get'],
  ['/admin/analytics/works/{id}', 'get'],
  ['/admin/analytics/works/{id}/chapters', 'get'],
  ['/admin/analytics/rankings', 'get'],
  ['/admin/works', 'get'],
  ['/admin/works', 'post'],
  ['/admin/works/{id}', 'get'],
  ['/admin/works/{id}', 'put'],
  ['/admin/works/{id}/status', 'patch'],
  ['/admin/works/{id}/tags/apply', 'patch'],
  ['/admin/works/{id}', 'delete'],
  ['/admin/works/{workId}/chapters', 'get'],
  ['/admin/chapters/{id}/preview', 'get'],
  ['/admin/chapters/{id}', 'patch'],
  ['/admin/works/{workId}/chapters/reorder', 'put'],
  ['/admin/works/{workId}/chapters/status', 'patch'],
  ['/admin/works/{workId}/chapters/publish-all', 'post'],
  ['/admin/works/{workId}/chapters/batch-delete', 'post'],
  ['/admin/chapters/{id}/novel-index', 'put'],
  ['/admin/chapters/{id}/manga-pages/uploads', 'post'],
  ['/admin/chapters/{id}/manga-pages', 'put'],
  ['/admin/works/{workId}/chapters/uploads', 'post'],
  ['/admin/works/{workId}/chapters/uploads/{resourceId}/presign', 'post'],
  ['/admin/works/{workId}/chapters/uploads/{resourceId}/commit', 'post'],
  ['/admin/works/{id}/reader-classifications', 'get'],
  ['/admin/tags', 'get'],
  ['/admin/tags/all', 'get'],
  ['/admin/tags', 'post'],
  ['/admin/tags/{id}', 'put'],
  ['/admin/tags/{id}/works', 'patch'],
  ['/admin/tags/{id}', 'delete'],
  ['/admin/feedbacks', 'get'],
  ['/admin/featured', 'get'],
  ['/admin/featured', 'put'],
  ['/admin/jobs', 'get'],
  ['/admin/jobs/{name}/trigger', 'post'],
  ['/admin/resources', 'post'],
  ['/admin/resources/{id}/verify', 'post'],
  ['/admin/recommendations/config', 'get'],
  ['/admin/recommendations/config', 'put'],
  ['/admin/recommendations/versions', 'get'],
  ['/admin/recommendations/versions/{version}/rollback', 'post'],
  ['/admin/recommendations/preview/feed', 'post'],
  ['/admin/recommendations/preview/hot', 'post'],
  ['/admin/recommendations/metrics', 'get'],
  ['/admin/rate-limits/config', 'get'],
  ['/admin/rate-limits/config', 'put'],
  ['/admin/rate-limits/versions', 'get'],
  ['/admin/rate-limits/versions/{version}/rollback', 'post'],
  ['/admin/rate-limits/metrics', 'get'],
];

describe('OpenAPI generation', () => {
  it('从完整 contract 无报错生成覆盖全部 104 个端点的合法 OpenAPI JSON 文档', async () => {
    const generator = new OpenAPIGenerator({
      converters: [new ZodToJsonSchemaConverter()],
    });

    const document = await generator.generate(contract, {
      version: '3.1.0',
      base: {
        info: {
          title: 'Moelian API',
          version: '2.0.0',
        },
        components: {
          securitySchemes: {
            bearerAuth: {
              type: 'http',
              scheme: 'bearer',
              bearerFormat: 'JWT',
            },
            userSessionCookie: {
              type: 'apiKey',
              in: 'cookie',
              name: USER_SESSION_COOKIE,
            },
          },
        },
      },
      errorStatuses: ERROR_STATUS_MAP,
    });

    expect(document.openapi).toBe('3.1.0');
    expect(() => JSON.stringify(document)).not.toThrow();

    const paths = document.paths ?? {};
    let expectedCount = 0;
    for (const [path, method] of EXPECTED_OPERATIONS) {
      const pathItem = paths[path];
      expect(pathItem, `missing path ${path}`).toBeDefined();
      const operation = pathItem?.[method];
      expect(operation, `missing operation ${method.toUpperCase()} ${path}`).toBeDefined();
      expectedCount += 1;
    }
    expect(expectedCount).toBe(104);

    const httpMethodSet = new Set<string>(HTTP_METHODS);
    let totalGeneratedCount = 0;
    const pathValues: Array<unknown> = Object.values(paths);
    for (const pathItem of pathValues) {
      if (typeof pathItem !== 'object' || pathItem === null) continue;
      for (const key of Object.keys(pathItem)) {
        if (httpMethodSet.has(key)) totalGeneratedCount += 1;
      }
    }
    expect(totalGeneratedCount).toBe(104);

    expect(paths['/public/feedbacks']?.post?.responses).toHaveProperty('204');
    expect(paths['/public/feedbacks']?.post?.security).toBeUndefined();
    expect(paths['/admin/feedbacks']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/public/reader-classifications']?.post?.responses).toHaveProperty('409');
    expect(paths['/public/reader-classifications']?.post?.security).toBeUndefined();
    expect(paths['/admin/works/{id}/reader-classifications']?.get?.security).toEqual([
      { bearerAuth: [] },
    ]);
    expect(paths['/public/chapters/{id}/content']?.get?.security).toBeUndefined();
    expect(paths['/public/chapters/{id}/content']?.get?.responses).toHaveProperty('409');
    expect(paths['/admin/chapters/{id}/preview']?.get?.responses).toHaveProperty('409');
    expect(paths['/admin/chapters/{id}']?.patch?.responses).toHaveProperty('204');
    expect(paths['/admin/chapters/{id}']?.patch?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{workId}/chapters/reorder']?.put?.responses).toHaveProperty('204');
    expect(paths['/admin/works/{workId}/chapters/reorder']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{workId}/chapters/status']?.patch?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{workId}/chapters/publish-all']?.post?.security).toEqual([
      { bearerAuth: [] },
    ]);
    expect(paths['/admin/works/{workId}/chapters/batch-delete']?.post?.security).toEqual([
      { bearerAuth: [] },
    ]);
    expect(paths['/public/analytics/events']?.post?.responses).toHaveProperty('204');
    expect(paths['/public/analytics/events']?.post?.security).toBeUndefined();
    expect(paths['/public/analytics/events/batch']?.post?.responses).toHaveProperty('204');
    expect(paths['/public/analytics/events/batch']?.post?.security).toBeUndefined();
    expect(paths['/admin/analytics/overview']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/analytics/pulse']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/jobs']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/jobs/{name}/trigger']?.post?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/resources']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/resources/{id}/verify']?.post?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/resources/{id}/verify']?.post?.responses).toHaveProperty('400');
    expect(paths['/admin/chapters/{id}/novel-index']?.put?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/chapters/{id}/novel-index']?.put?.responses).toHaveProperty('400');
    expect(paths['/admin/chapters/{id}/novel-index']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{workId}/chapters/uploads']?.post?.security).toEqual([
      { bearerAuth: [] },
    ]);
    expect(paths['/admin/works/{workId}/chapters/uploads']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/works/{workId}/chapters/uploads']?.post?.responses).toHaveProperty('409');
    expect(
      paths['/admin/works/{workId}/chapters/uploads/{resourceId}/presign']?.post?.security,
    ).toEqual([{ bearerAuth: [] }]);
    expect(
      paths['/admin/works/{workId}/chapters/uploads/{resourceId}/presign']?.post?.responses,
    ).toHaveProperty('409');
    expect(
      paths['/admin/works/{workId}/chapters/uploads/{resourceId}/commit']?.post?.security,
    ).toEqual([{ bearerAuth: [] }]);
    expect(
      paths['/admin/works/{workId}/chapters/uploads/{resourceId}/commit']?.post?.responses,
    ).toHaveProperty('400');
    expect(
      paths['/admin/works/{workId}/chapters/uploads/{resourceId}/commit']?.post?.responses,
    ).toHaveProperty('409');
    expect(paths['/admin/tags']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/tags']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/tags/{id}']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/tags/{id}']?.delete?.responses).toHaveProperty('409');
    expect(paths['/public/tags']?.get?.security).toBeUndefined();
    expect(paths['/admin/admins']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/admins']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/admins/{id}']?.patch?.responses).toHaveProperty('204');
    expect(paths['/admin/admins/{id}/status']?.patch?.responses).toHaveProperty('204');
    expect(paths['/admin/admins/{id}/status']?.patch?.responses).toHaveProperty('403');
    expect(paths['/admin/admins/{id}/status']?.patch?.responses).toHaveProperty('409');
    expect(paths['/admin/admins/{id}/reset-password']?.post?.responses).toHaveProperty('403');
    expect(paths['/admin/admins/{id}']?.delete?.responses).toHaveProperty('204');
    expect(paths['/admin/admins']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/works']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/works']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{id}']?.put?.responses).toHaveProperty('204');
    expect(paths['/admin/works/{id}']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{id}/status']?.patch?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{id}/tags/apply']?.patch?.responses).toHaveProperty('404');
    expect(paths['/admin/works/{id}']?.delete?.responses).toHaveProperty('204');
    expect(paths['/admin/works/{id}']?.delete?.responses).toHaveProperty('409');
    expect(paths['/auth/login']?.post?.responses).toHaveProperty('401');
    expect(paths['/auth/login']?.post?.responses).toHaveProperty('403');
    expect(paths['/auth/logout']?.post?.responses).toHaveProperty('204');
    expect(paths['/auth/me']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/auth/me']?.patch?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/auth/me']?.patch?.responses).toHaveProperty('400');
    expect(paths['/auth/me']?.patch?.responses).toHaveProperty('403');
    expect(paths['/auth/password']?.patch?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/auth/password']?.patch?.responses).toHaveProperty('400');
    expect(paths['/public/works']?.get?.security).toBeUndefined();
    expect(paths['/public/works/popular']?.get?.security).toBeUndefined();
    expect(paths['/public/works/suggest']?.get?.security).toBeUndefined();
    expect(paths['/public/works/random']?.get?.security).toBeUndefined();
    expect(paths['/public/works/timeline']?.get?.security).toBeUndefined();
    expect(paths['/public/works/rankings']?.get?.security).toBeUndefined();
    expect(paths['/public/featured']?.get?.security).toBeUndefined();
    expect(paths['/admin/featured']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/featured']?.put?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/featured']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/rate-limits/config']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/rate-limits/config']?.put?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/rate-limits/config']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/rate-limits/versions']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/rate-limits/versions/{version}/rollback']?.post?.security).toEqual([
      { bearerAuth: [] },
    ]);
    expect(paths['/admin/rate-limits/versions/{version}/rollback']?.post?.responses).toHaveProperty(
      '409',
    );
    expect(paths['/admin/rate-limits/metrics']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/public/sitemap']?.get?.security).toBeUndefined();
    expect(paths['/user/auth/register']?.post?.responses).toHaveProperty('201');
    expect(paths['/user/auth/session']?.get?.security).toEqual([{}, { userSessionCookie: [] }]);
    expect(paths['/user/auth/logout']?.post?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/auth/password/change']?.post?.security).toEqual([
      { userSessionCookie: [] },
    ]);
    expect(paths['/user/me']?.get?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/me']?.patch?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/me/delete']?.post?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/me/delete']?.post?.responses).toHaveProperty('204');
    expect(paths['/user/avatar/upload']?.post?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/avatar/update']?.post?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/shelf']?.get?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/shelf/{workId}']?.put?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/shelf/{workId}']?.delete?.responses).toHaveProperty('204');
    expect(paths['/user/shelf/batch-remove']?.post?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/works/{workId}/state']?.get?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/history']?.get?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/history/{workId}']?.put?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/history/batch-remove']?.post?.security).toEqual([
      { userSessionCookie: [] },
    ]);
    expect(paths['/user/recommendations/feed']?.get?.security).toEqual([{ userSessionCookie: [] }]);
    expect(paths['/user/recommendations/dismiss']?.post?.security).toEqual([
      { userSessionCookie: [] },
    ]);
    expect(paths['/user/recommendations/dismiss']?.post?.responses).toHaveProperty('204');

    const schemas = document.components?.schemas ?? {};
    expect(schemas).toHaveProperty('InvalidCredentials');
    expect(schemas).toHaveProperty('AdminDisabled');
    expect(schemas).not.toHaveProperty('UserDisabled');
    expect(schemas).toHaveProperty('CurrentPasswordInvalid');
    expect(schemas).toHaveProperty('AdminSelfActionForbidden');
    expect(schemas).toHaveProperty('LastActiveAdminRequired');
    expect(schemas).toHaveProperty('WorkTitleConflict');
    expect(schemas).toHaveProperty('WorkNoPublishedChapters');
    expect(schemas).toHaveProperty('WorkContentTypeLocked');
    expect(schemas).toHaveProperty('WorkHasChapters');
    expect(schemas).toHaveProperty('MultipleEndingTags');
    expect(schemas).toHaveProperty('ChapterOrderStale');
    expect(schemas).toHaveProperty('TagNotFound');
    expect(schemas).toHaveProperty('TagKindLocked');
    expect(schemas).toHaveProperty('ResourceInvalid');
    expect(schemas).not.toHaveProperty('UploadBatchExpired');
    expect(schemas).not.toHaveProperty('ChapterUploading');
    expect(schemas).not.toHaveProperty('StagingUnitExpired');
    expect(schemas).toHaveProperty('ResourceNotUploaded');
    expect(schemas).toHaveProperty('RequestIdConflict');
    expect(schemas).toHaveProperty('ClassificationTagStale');
    expect(schemas).toHaveProperty('UserCodeInvalid');
    expect(schemas).toHaveProperty('UserAccountConflict');
  });
});
