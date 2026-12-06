import { IncomingMessage, ServerResponse } from 'node:http';

import { Inject, Injectable, NestMiddleware, Optional } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { LOCAL_STORAGE_DEV_PATH_PREFIX } from '#infra/config/env.schema.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ErrorHandlerService } from '#infra/errors/error-handler.service.ts';
import { getRequestContext } from '#infra/observability/request-context.ts';
import { collectBoundedJsonRoutes, contract } from '@moelian/contracts';
import type { BoundedJsonRoute } from '@moelian/contracts';

export type { BoundedJsonRoute } from '@moelian/contracts';

export const BOUNDED_JSON_ROUTES = Symbol('BOUNDED_JSON_ROUTES');

/**
 * 未在路由表中显式收紧的写接口默认 JSON 字节上限（1 MiB），
 * 防止关闭 Nest 全局 bodyParser 后由 @orpc/nest 无上限缓冲请求流导致内存耗尽。
 */
const DEFAULT_MAX_JSON_BODY_BYTES = 1024 * 1024;

export const DEFAULT_BOUNDED_JSON_ROUTES: ReadonlyArray<BoundedJsonRoute> =
  collectBoundedJsonRoutes(contract);

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const REGEX_ESCAPE_PATTERN = /[.*+?^${}()|[\]\\]/g;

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

interface CompiledBoundedJsonRoute {
  readonly method: string;
  readonly matches: (path: string) => boolean;
  readonly maxBytes: number;
  readonly strict: boolean;
}

const compilePathMatcher = (template: string): ((path: string) => boolean) => {
  const normalized = normalizePath(template);
  if (!normalized.includes('{')) {
    return (path) => path === normalized;
  }
  const pattern = normalized
    .split('/')
    .map((segment) =>
      segment.startsWith('{') && segment.endsWith('}') && segment.length > 2
        ? '[^/]+'
        : segment.replace(REGEX_ESCAPE_PATTERN, '\\$&'),
    )
    .join('/');
  const regex = new RegExp(`^${pattern}$`);
  return (path) => regex.test(path);
};

export interface ReadBoundedJsonOptions {
  readonly allowEmptyBody?: boolean;
}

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
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
  if (!allowEmptyBody && contentType !== 'application/json') {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
  if (allowEmptyBody && contentType !== undefined && contentType !== 'application/json') {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }

  const contentLength = firstHeaderValue(req.headers['content-length']);
  if (contentLength !== undefined && Number(contentLength) > maxBytes) {
    throw new AppError('PAYLOAD_TOO_LARGE');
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
      throw new AppError('PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }

  if (size === 0 && allowEmptyBody) {
    return undefined;
  }
  if (contentType !== 'application/json') {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    return JSON.parse(text) as unknown;
  } catch {
    throw new AppError('BAD_REQUEST', '请求内容不是有效的 UTF-8 JSON');
  }
};

export interface BoundedJsonRequest extends IncomingMessage {
  originalUrl?: string;
  body?: unknown;
}

@Injectable()
export class BoundedJsonMiddleware implements NestMiddleware {
  private readonly routes: ReadonlyArray<CompiledBoundedJsonRoute>;

  constructor(
    private readonly errorHandler: ErrorHandlerService,
    @Optional()
    @Inject(BOUNDED_JSON_ROUTES)
    routes?: ReadonlyArray<BoundedJsonRoute>,
    @Optional()
    private readonly config?: AppConfigService,
  ) {
    this.routes = (routes ?? DEFAULT_BOUNDED_JSON_ROUTES).map((route) => ({
      method: route.method.toUpperCase(),
      matches: compilePathMatcher(route.path),
      maxBytes: route.maxBytes,
      strict: route.strict ?? true,
    }));
  }

  async use(
    req: BoundedJsonRequest,
    res: ServerResponse,
    next: (error?: unknown) => void,
  ): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const path = normalizePath(req.originalUrl ?? req.url);

    // 仅开发态本地盘驱动放行 /__dev/storage/* 二进制直传，生产及 COS 驱动保持全路由 JSON 门禁。
    if (
      method === 'PUT' &&
      this.config?.isLocalStorageDevEnabled === true &&
      path.startsWith(LOCAL_STORAGE_DEV_PATH_PREFIX)
    ) {
      next();
      return;
    }

    const matched = this.routes.find((route) => route.method === method && route.matches(path));

    if (!matched && !BODY_METHODS.has(method)) {
      next();
      return;
    }

    const maxBytes = matched?.maxBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;
    const allowEmptyBody = matched ? !matched.strict : true;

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
      this.errorHandler.writeNodeErrorResponse(req, res, error);
    }
  }
}
