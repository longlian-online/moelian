import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod';
import { describe, expect, it } from 'vitest';

import { contract, ERROR_STATUS_MAP } from '../src';

type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';
const HTTP_METHODS: ReadonlyArray<HttpMethod> = ['get', 'post', 'put', 'patch', 'delete'];

const EXPECTED_OPERATIONS: ReadonlyArray<readonly [`/${string}`, HttpMethod]> = [
  ['/auth/login', 'post'],
  ['/auth/refresh', 'post'],
  ['/auth/logout', 'post'],
  ['/auth/me', 'get'],
  ['/auth/me', 'patch'],
  ['/auth/password', 'patch'],
  ['/public/works', 'get'],
  ['/public/works/{id}', 'get'],
  ['/public/works/{id}/recommendations', 'get'],
  ['/public/chapters/{id}/content', 'get'],
  ['/public/tags', 'get'],
  ['/public/analytics/events', 'post'],
  ['/public/feedbacks', 'post'],
  ['/public/reader-classifications', 'post'],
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
  ['/admin/upload-batches', 'post'],
  ['/admin/upload-batches/{id}', 'get'],
  ['/admin/upload-batches/{id}/chapters/{clientId}/complete', 'post'],
  ['/admin/upload-batches/cancel', 'post'],
  ['/admin/staging-units', 'post'],
  ['/admin/staging-units', 'get'],
  ['/admin/staging-units/{id}', 'get'],
  ['/admin/staging-units/{id}/seal', 'post'],
  ['/admin/staging-units/{id}', 'patch'],
  ['/admin/staging-units/{id}/novel-index', 'put'],
  ['/admin/staging-units/{id}/promote', 'post'],
  ['/admin/staging-units/batch-promote', 'post'],
  ['/admin/staging-units/{id}', 'delete'],
  ['/admin/works/{id}/reader-classifications', 'get'],
  ['/admin/tags', 'get'],
  ['/admin/tags/all', 'get'],
  ['/admin/tags', 'post'],
  ['/admin/tags/{id}', 'put'],
  ['/admin/tags/{id}/works', 'patch'],
  ['/admin/tags/{id}', 'delete'],
  ['/admin/feedbacks', 'get'],
  ['/admin/resources', 'post'],
  ['/admin/resources/{id}/verify', 'post'],
];

describe('OpenAPI generation', () => {
  it('从完整 contract 无报错生成覆盖全部 63 个端点的合法 OpenAPI JSON 文档', async () => {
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
          },
        },
      },
      errorStatusMap: ERROR_STATUS_MAP,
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
    expect(expectedCount).toBe(63);

    const httpMethodSet: ReadonlySet<string> = new Set(HTTP_METHODS);
    let totalGeneratedCount = 0;
    const pathValues: ReadonlyArray<unknown> = Object.values(paths);
    for (const pathItem of pathValues) {
      if (typeof pathItem !== 'object' || pathItem === null) continue;
      for (const key of Object.keys(pathItem)) {
        if (httpMethodSet.has(key)) totalGeneratedCount += 1;
      }
    }
    expect(totalGeneratedCount).toBe(63);

    expect(paths['/public/feedbacks']?.post?.responses).toHaveProperty('204');
    expect(paths['/public/feedbacks']?.post?.security).toBeUndefined();
    expect(paths['/admin/feedbacks']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/public/reader-classifications']?.post?.responses).toHaveProperty('409');
    expect(paths['/public/reader-classifications']?.post?.security).toBeUndefined();
    expect(paths['/admin/works/{id}/reader-classifications']?.get?.security).toEqual([
      { bearerAuth: [] },
    ]);
    expect(paths['/admin/upload-batches']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/upload-batches']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/upload-batches']?.post?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/upload-batches/{id}']?.get?.responses).toHaveProperty('410');
    expect(
      paths['/admin/upload-batches/{id}/chapters/{clientId}/complete']?.post?.responses,
    ).toHaveProperty('409');
    expect(
      paths['/admin/upload-batches/{id}/chapters/{clientId}/complete']?.post?.responses,
    ).toHaveProperty('410');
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
    expect(paths['/admin/analytics/overview']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/analytics/pulse']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/resources']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/resources/{id}/verify']?.post?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/resources/{id}/verify']?.post?.responses).toHaveProperty('400');
    expect(paths['/admin/chapters/{id}/novel-index']?.put?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/chapters/{id}/novel-index']?.put?.responses).toHaveProperty('400');
    expect(paths['/admin/chapters/{id}/novel-index']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/staging-units']?.post?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/staging-units']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/staging-units']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/staging-units']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/staging-units/{id}']?.get?.responses).toHaveProperty('410');
    expect(paths['/admin/staging-units/{id}/seal']?.post?.responses).toHaveProperty('410');
    expect(paths['/admin/staging-units/{id}/seal']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/staging-units/{id}/seal']?.post?.responses).toHaveProperty('400');
    expect(paths['/admin/staging-units/{id}']?.patch?.responses).toHaveProperty('410');
    expect(paths['/admin/staging-units/{id}']?.patch?.responses).toHaveProperty('409');
    expect(paths['/admin/staging-units/{id}/novel-index']?.put?.responses).toHaveProperty('410');
    expect(paths['/admin/staging-units/{id}/novel-index']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/staging-units/{id}/novel-index']?.put?.responses).toHaveProperty('400');
    expect(paths['/admin/staging-units/{id}/promote']?.post?.responses).toHaveProperty('410');
    expect(paths['/admin/staging-units/{id}/promote']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/staging-units/batch-promote']?.post?.responses).toHaveProperty('410');
    expect(paths['/admin/staging-units/batch-promote']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/staging-units/{id}']?.delete?.responses).toHaveProperty('409');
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
    expect(schemas).toHaveProperty('UploadBatchExpired');
    expect(schemas).toHaveProperty('StagingUnitExpired');
    expect(schemas).toHaveProperty('ResourceNotUploaded');
    expect(schemas).toHaveProperty('RequestIdConflict');
    expect(schemas).toHaveProperty('ClassificationTagStale');
  });
});
