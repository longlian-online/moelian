import { IncomingMessage, ServerResponse } from 'node:http';

import { Inject, Injectable, NestMiddleware, Optional } from '@nestjs/common';

import { PUBLIC_ERRORS } from '@moelian/contracts/errors';

import { getRequestContext } from '../observability/request-context.ts';

export interface BoundedJsonRoute {
  readonly path: string;
  readonly method: string;
  readonly maxBytes: number;
}

export const BOUNDED_JSON_ROUTES = Symbol('BOUNDED_JSON_ROUTES');

export const DEFAULT_BOUNDED_JSON_ROUTES: ReadonlyArray<BoundedJsonRoute> = [
  { path: '/public/feedbacks', method: 'POST', maxBytes: 16 * 1024 },
  { path: '/public/reader-classifications', method: 'POST', maxBytes: 4 * 1024 },
];

type BoundedJsonErrorCode = 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'BAD_REQUEST';

class BoundedJsonRejection extends Error {
  constructor(
    readonly status: 400 | 413 | 415,
    readonly code: BoundedJsonErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BoundedJsonRejection';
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

/**
 * 在解析 JSON 之前按流式字节上限与媒体类型校验请求体，防止超大或压缩炸弹载荷耗尽内存。
 * 完整延续原 apps/main/server/utils/bounded-json.ts 的 413 / 415 / 400 语义。
 */
export const readBoundedJsonStream = async (
  req: IncomingMessage,
  maxBytes: number,
): Promise<unknown> => {
  const rawContentType = firstHeaderValue(req.headers['content-type']);
  const contentType = rawContentType?.split(';', 1)[0]?.trim().toLowerCase();
  const encoding = firstHeaderValue(req.headers['content-encoding'])?.trim().toLowerCase();

  if (contentType !== 'application/json' || (encoding && encoding !== 'identity')) {
    throw new BoundedJsonRejection(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      PUBLIC_ERRORS.UNSUPPORTED_MEDIA_TYPE.message,
    );
  }

  const contentLength = firstHeaderValue(req.headers['content-length']);
  if (contentLength !== undefined && Number(contentLength) > maxBytes) {
    throw new BoundedJsonRejection(
      413,
      'PAYLOAD_TOO_LARGE',
      PUBLIC_ERRORS.PAYLOAD_TOO_LARGE.message,
    );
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
      throw new BoundedJsonRejection(
        413,
        'PAYLOAD_TOO_LARGE',
        PUBLIC_ERRORS.PAYLOAD_TOO_LARGE.message,
      );
    }
    chunks.push(chunk);
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    return JSON.parse(text) as unknown;
  } catch {
    throw new BoundedJsonRejection(400, 'BAD_REQUEST', '请求内容不是有效的 UTF-8 JSON');
  }
};

const sendRejection = (
  req: IncomingMessage,
  res: ServerResponse,
  rejection: BoundedJsonRejection,
): void => {
  const requestContext = getRequestContext();
  if (requestContext) {
    requestContext.errorCode = rejection.code;
  }
  if ((rejection.status === 413 || rejection.status === 415) && req.httpVersionMajor === 1) {
    res.setHeader('Connection', 'close');
  }
  res.statusCode = rejection.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      defined: true,
      code: rejection.code,
      status: rejection.status,
      message: rejection.message,
    }),
  );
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
    if (!matched) {
      next();
      return;
    }

    try {
      req.body = await readBoundedJsonStream(req, matched.maxBytes);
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
