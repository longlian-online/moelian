import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod';
import { describe, expect, it } from 'vitest';

import { contract, ERROR_STATUS_MAP } from '../src';

type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

const EXPECTED_OPERATIONS: ReadonlyArray<readonly [`/${string}`, HttpMethod]> = [
  ['/auth/login', 'post'],
  ['/auth/refresh', 'post'],
  ['/auth/logout', 'post'],
  ['/auth/me', 'get'],
  ['/auth/password', 'patch'],
  ['/public/works', 'get'],
  ['/public/works/{id}', 'get'],
  ['/public/works/{id}/recommendations', 'get'],
  ['/public/chapters/{id}/content', 'get'],
  ['/public/tags', 'get'],
  ['/public/analytics/events', 'post'],
  ['/public/feedbacks', 'post'],
  ['/public/reader-classifications', 'post'],
  ['/admin/analytics/overview', 'get'],
  ['/admin/analytics/works', 'get'],
  ['/admin/analytics/works/{id}', 'get'],
  ['/admin/analytics/works/{id}/chapters', 'get'],
  ['/admin/chapters', 'get'],
  ['/admin/chapters/{id}', 'put'],
  ['/admin/chapters/{id}/status', 'patch'],
  ['/admin/chapters/{id}', 'delete'],
  ['/admin/feedbacks', 'get'],
  ['/admin/resources', 'post'],
  ['/admin/tags', 'get'],
  ['/admin/tags/all', 'get'],
  ['/admin/tags', 'post'],
  ['/admin/tags/{id}', 'put'],
  ['/admin/tags/{id}/works', 'patch'],
  ['/admin/tags/{id}', 'delete'],
  ['/admin/upload-batches', 'post'],
  ['/admin/upload-batches/{id}', 'get'],
  ['/admin/upload-batches/{id}/chapters/{clientId}/complete', 'post'],
  ['/admin/upload-batches/cancel', 'post'],
  ['/admin/users', 'get'],
  ['/admin/users', 'post'],
  ['/admin/users/{id}/status', 'patch'],
  ['/admin/users/{id}/reset-password', 'post'],
  ['/admin/users/{id}', 'delete'],
  ['/admin/works', 'get'],
  ['/admin/works', 'post'],
  ['/admin/works/{id}', 'get'],
  ['/admin/works/{id}', 'put'],
  ['/admin/works/{id}', 'delete'],
  ['/admin/works/{id}/cover', 'patch'],
  ['/admin/works/{id}/status', 'patch'],
  ['/admin/works/{id}/publish-all', 'post'],
  ['/admin/works/{id}/tags', 'patch'],
  ['/admin/works/{id}/reader-classifications', 'get'],
];

describe('OpenAPI generation', () => {
  it('从完整 contract 无报错生成覆盖全部 48 个端点的合法 OpenAPI JSON 文档', async () => {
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
    let operationCount = 0;
    for (const [path, method] of EXPECTED_OPERATIONS) {
      const pathItem = paths[path];
      expect(pathItem, `missing path ${path}`).toBeDefined();
      const operation = pathItem?.[method];
      expect(operation, `missing operation ${method.toUpperCase()} ${path}`).toBeDefined();
      operationCount += 1;
    }
    expect(operationCount).toBe(48);

    // 验证状态码、业务错误响应与 Bearer 鉴权标记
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
    expect(paths['/admin/chapters/{id}']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/chapters/{id}/status']?.patch?.responses).toHaveProperty('409');
    expect(paths['/admin/chapters/{id}']?.delete?.responses).toHaveProperty('204');
    expect(paths['/public/analytics/events']?.post?.responses).toHaveProperty('204');
    expect(paths['/public/analytics/events']?.post?.security).toBeUndefined();
    expect(paths['/admin/analytics/overview']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/resources']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/tags']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/tags']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/tags/{id}']?.delete?.responses).toHaveProperty('409');
    expect(paths['/public/tags']?.get?.security).toBeUndefined();
    expect(paths['/admin/users']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/users']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/users/{id}/status']?.patch?.responses).toHaveProperty('204');
    expect(paths['/admin/users/{id}']?.delete?.responses).toHaveProperty('204');
    expect(paths['/admin/users']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/admin/works']?.post?.responses).toHaveProperty('201');
    expect(paths['/admin/works']?.post?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{id}']?.put?.responses).toHaveProperty('204');
    expect(paths['/admin/works/{id}']?.put?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{id}']?.delete?.responses).toHaveProperty('204');
    expect(paths['/admin/works/{id}']?.delete?.responses).toHaveProperty('409');
    expect(paths['/admin/works/{id}/tags']?.patch?.responses).toHaveProperty('204');
    expect(paths['/admin/works/{id}/tags']?.patch?.responses).toHaveProperty('404');
    expect(paths['/auth/login']?.post?.responses).toHaveProperty('401');
    expect(paths['/auth/login']?.post?.responses).toHaveProperty('403');
    expect(paths['/auth/logout']?.post?.responses).toHaveProperty('204');

    expect(paths['/admin/works']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/auth/me']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/auth/password']?.patch?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/public/works']?.get?.security).toBeUndefined();

    // 验证业务错误码已注册到 components.schemas
    const schemas = document.components?.schemas ?? {};
    expect(schemas).toHaveProperty('InvalidCredentials');
    expect(schemas).toHaveProperty('UserDisabled');
    expect(schemas).toHaveProperty('WorkTitleConflict');
    expect(schemas).toHaveProperty('WorkHasChapters');
    expect(schemas).toHaveProperty('TagNotFound');
    expect(schemas).toHaveProperty('UploadBatchExpired');
    expect(schemas).toHaveProperty('RequestIdConflict');
    expect(schemas).toHaveProperty('ClassificationTagStale');
  });
});
