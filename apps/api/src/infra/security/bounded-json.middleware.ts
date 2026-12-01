import { IncomingMessage, ServerResponse } from 'node:http';

import { Inject, Injectable, NestMiddleware, Optional } from '@nestjs/common';

import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import { getRequestContext } from '../observability/request-context.ts';
import { buildSecurityErrorBody } from './security-error.ts';
import type { SecurityErrorCode } from './security-error.ts';

export interface BoundedJsonRoute {
  readonly path: string;
  readonly method: string;
  readonly maxBytes: number;
  readonly strict?: boolean;
}

export const BOUNDED_JSON_ROUTES = Symbol('BOUNDED_JSON_ROUTES');

/**
 * 未在路由表中显式收紧的写接口默认 JSON 字节上限（1 MiB），
 * 防止关闭 Nest 全局 bodyParser 后由 @orpc/nest 无上限缓冲请求流导致内存耗尽。
 */
const DEFAULT_MAX_JSON_BODY_BYTES = 1024 * 1024;

export const DEFAULT_BOUNDED_JSON_ROUTES: ReadonlyArray<BoundedJsonRoute> = [
  { path: '/public/feedbacks', method: 'POST', maxBytes: 16 * 1024, strict: true },
  { path: '/public/reader-classifications', method: 'POST', maxBytes: 4 * 1024, strict: true },
  { path: '/auth/login', method: 'POST', maxBytes: 16 * 1024, strict: true },
  { path: '/public/analytics/events', method: 'POST', maxBytes: 64 * 1024, strict: true },
  { path: '/admin/upload-batches', method: 'POST', maxBytes: 2 * 1024 * 1024, strict: true },
];

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

type BoundedJsonErrorCode = Extract<
  SecurityErrorCode,
  'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'BAD_REQUEST'
>;

class BoundedJsonRejection extends Error {
  readonly status: number;

  constructor(
    readonly code: BoundedJsonErrorCode,
    readonly customMessage?: string,
  ) {
    super(customMessage ?? code);
    this.name = 'BoundedJsonRejection';
    this.status = ERROR_STATUS_MAP[code] ?? 500;
  }
}

const firstHeaderValue = (value: string | ReadonlyArray<string> | undefined): string | undefined =>
  typeof value === 'string' ? value : value?.[0];

const normalizePath = (rawUrl: string | undefined): string => {
  if (!rawUrl) return '/';
  const queryIndex = rawUrl.indexOf('?');
  const path = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
  if (path.length > 1 && path.endsWith('/')) {
    return path.slice(0, -1);
  }
  return path;
};

export interface ReadBoundedJsonOptions {
  readonly allowEmptyBody?: boolean;
}

/**
 * 在解析 JSON 之前按流式字节上限与媒体类型校验请求体，防止超大或压缩炸弹载荷耗尽内存。
 * 完整延续原 apps/main/server/utils/bounded-json.ts 的 413 / 415 / 400 语义，
 * 并为所有非显式配置的写路由提供默认字节上限保护。
 */
export const readBoundedJsonStream = async (
  req: IncomingMessage,
  maxBytes: number,
  options?: ReadBoundedJsonOptions,
): Promise<unknown> => {
  const allowEmptyBody = options?.allowEmptyBody ?? false;
  const rawContentType = firstHeaderValue(req.headers['content-type']);
  const contentType = rawContentType?.split(';', 1)[0]?.trim().toLowerCase();
  const encoding = firstHeaderValue(req.headers['content-encoding'])?.trim().toLowerCase();

  if (encoding && encoding !== 'identity') {
    throw new BoundedJsonRejection('UNSUPPORTED_MEDIA_TYPE');
  }
  if (!allowEmptyBody && contentType !== 'application/json') {
    throw new BoundedJsonRejection('UNSUPPORTED_MEDIA_TYPE');
  }
  if (allowEmptyBody && contentType !== undefined && contentType !== 'application/json') {
    throw new BoundedJsonRejection('UNSUPPORTED_MEDIA_TYPE');
  }

  const contentLength = firstHeaderValue(req.headers['content-length']);
  if (contentLength !== undefined && Number(contentLength) > maxBytes) {
    throw new BoundedJsonRejection('PAYLOAD_TOO_LARGE');
  }

  const chunks: Array<Uint8Array> = [];
  let size = 0;

  // 使用 destroyOnReturn: false，在超限时停止迭代但保留底层连接以便写回 413 响应。
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    const chunk: unknown = part;
    if (!(chunk instanceof Uint8Array)) {
      throw new TypeError('请求流未返回字节数据');
    }
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw new BoundedJsonRejection('PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }

  if (size === 0 && allowEmptyBody) {
    return undefined;
  }
  if (contentType !== 'application/json') {
    throw new BoundedJsonRejection('UNSUPPORTED_MEDIA_TYPE');
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    return JSON.parse(text) as unknown;
  } catch {
    throw new BoundedJsonRejection('BAD_REQUEST', '请求内容不是有效的 UTF-8 JSON');
  }
};

const sendRejection = (
  req: IncomingMessage,
  res: ServerResponse,
  rejection: BoundedJsonRejection,
): void => {
  const body = buildSecurityErrorBody(rejection.code, rejection.customMessage);
  if ((body.status === 413 || body.status === 415) && req.httpVersionMajor === 1) {
    res.setHeader('Connection', 'close');
  }
  res.statusCode = body.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
};

export interface BoundedJsonRequest extends IncomingMessage {
  originalUrl?: string;
  body?: unknown;
}

@Injectable()
export class BoundedJsonMiddleware implements NestMiddleware {
  private readonly routes: ReadonlyArray<BoundedJsonRoute>;

  constructor(
    @Optional()
    @Inject(BOUNDED_JSON_ROUTES)
    routes?: ReadonlyArray<BoundedJsonRoute>,
  ) {
    this.routes = routes ?? DEFAULT_BOUNDED_JSON_ROUTES;
  }

  async use(
    req: BoundedJsonRequest,
    res: ServerResponse,
    next: (error?: unknown) => void,
  ): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const path = normalizePath(req.originalUrl ?? req.url);
    const matched = this.routes.find(
      (route) => route.method.toUpperCase() === method && route.path === path,
    );

    if (!matched && !BODY_METHODS.has(method)) {
      next();
      return;
    }

    const maxBytes = matched?.maxBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;
    const allowEmptyBody = matched ? !(matched.strict ?? true) : true;

    try {
      const parsed = await readBoundedJsonStream(req, maxBytes, { allowEmptyBody });
      if (parsed !== undefined) {
        req.body = parsed;
      } else {
        // 标记请求流已被安全读空，避免下游 @standard-server/node 再次读取已结束流抛 TypeError。
        const requestContext = getRequestContext();
        if (requestContext) {
          requestContext.emptyBodyConsumed = true;
        }
      }
      next();
    } catch (error: unknown) {
      if (error instanceof BoundedJsonRejection) {
        sendRejection(req, res, error);
        return;
      }
      next(error);
    }
  }
}
