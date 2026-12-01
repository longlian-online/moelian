import type { IncomingMessage, ServerResponse } from 'node:http';

import { BadGatewayException, MethodNotAllowedException, NotFoundException } from '@nestjs/common';
import { ORPCError } from '@orpc/server';
import { describe, expect, it, vi } from 'vitest';

import { COMMON_ERRORS, DOMAIN_ERRORS, ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import { AppError } from '../../../src/infra/errors/app-error.ts';
import { ErrorHandlerService, toOrpcError } from '../../../src/infra/errors/error-handler.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import {
  createRequestContext,
  requestContextStorage,
} from '../../../src/infra/observability/request-context.ts';

const ORPC_ERROR_JSON_KEYS = new Set(['defined', 'code', 'message', 'data']);

const expectStrictOrpcErrorJsonKeys = (body: object): void => {
  for (const key of Object.keys(body)) {
    expect(ORPC_ERROR_JSON_KEYS.has(key)).toBe(true);
  }
  expect(body).not.toHaveProperty('status');
};

const createHarness = () => {
  const error = vi.fn<(message: unknown, meta?: Record<string, unknown>) => void>();
  const logger = { error } as unknown as AppLoggerService;
  const handler = new ErrorHandlerService(logger);
  return { handler, error };
};

describe('AppError & ErrorHandlerService 统一错误处理', () => {
  it('按契约默认文案与 ERROR_STATUS_MAP 构造 AppError 并准确转换为 ORPCError', () => {
    const conflict = new AppError('WORK_TITLE_CONFLICT');
    expect(conflict.code).toBe('WORK_TITLE_CONFLICT');
    expect(conflict.status).toBe(409);
    expect(conflict.message).toBe(DOMAIN_ERRORS.WORK_TITLE_CONFLICT.message);

    const expired = new AppError('UPLOAD_BATCH_EXPIRED', '批次已失效', {
      data: { attemptsRemaining: 3 },
    });
    expect(expired.status).toBe(410);
    expect(expired.message).toBe('批次已失效');

    const orpcError = toOrpcError(expired);
    expect(orpcError).toBeInstanceOf(ORPCError);
    expect(orpcError.code).toBe('UPLOAD_BATCH_EXPIRED');
    expect(orpcError.message).toBe('批次已失效');
    expect(orpcError.data).toEqual({ attemptsRemaining: 3 });
    expect(ERROR_STATUS_MAP[orpcError.code]).toBe(410);
  });

  it('translateForOrpc 对 4xx 仅写 errorCode 不报警，对未知异常脱敏为中文并只记录一次原始堆栈', () => {
    const { handler, error } = createHarness();

    const clientCtx = createRequestContext('POST');
    requestContextStorage.run(clientCtx, () => {
      const translated = handler.translateForOrpc(new AppError('INVALID_CREDENTIALS'));
      expect(translated).toBeInstanceOf(ORPCError);
      expect(translated.code).toBe('INVALID_CREDENTIALS');
      expect(clientCtx.errorCode).toBe('INVALID_CREDENTIALS');
      expect(clientCtx.systemError).toBeUndefined();
      expect(error).not.toHaveBeenCalled();
    });

    const serverCtx = createRequestContext('GET');
    const boom = new TypeError('database credential leak');
    requestContextStorage.run(serverCtx, () => {
      const translated = handler.translateForOrpc(boom);
      expect(translated).toBeInstanceOf(ORPCError);
      expect(translated.code).toBe('INTERNAL_SERVER_ERROR');
      expect(translated.message).toBe(COMMON_ERRORS.INTERNAL_SERVER_ERROR.message);
      expect(translated.cause).toBe(boom);
      expect(serverCtx.errorCode).toBe('INTERNAL_SERVER_ERROR');
      expect(serverCtx.systemError).toBe(true);
      expect(serverCtx.errorObserved).toBe(true);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith('服务端请求处理异常', {
        event: 'server.error',
        error: boom,
      });

      // 同一请求上下文内重复记账应幂等防重。
      handler.resolveHttpError(boom);
      expect(error).toHaveBeenCalledTimes(1);
    });
  });

  it('resolveHttpError 输出严格对齐 oRPC v2 的错误 JSON（不含 status 字段）并脱敏 5xx', () => {
    const { handler, error } = createHarness();

    const unauth = handler.resolveHttpError(new AppError('UNAUTHORIZED'));
    expect(unauth.status).toBe(401);
    expect(unauth.body).toEqual({
      defined: true,
      code: 'UNAUTHORIZED',
      message: COMMON_ERRORS.UNAUTHORIZED.message,
    });
    expectStrictOrpcErrorJsonKeys(unauth.body);

    const notFound = handler.resolveHttpError(new NotFoundException('Cannot GET /missing'));
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({
      defined: true,
      code: 'NOT_FOUND',
      message: COMMON_ERRORS.NOT_FOUND.message,
    });
    expectStrictOrpcErrorJsonKeys(notFound.body);

    const methodNotAllowed = handler.resolveHttpError(new MethodNotAllowedException());
    expect(methodNotAllowed.status).toBe(405);
    expect(methodNotAllowed.body).toEqual({
      defined: false,
      code: 'METHOD_NOT_SUPPORTED',
      message: 'Method Not Supported',
    });

    const badGateway = handler.resolveHttpError(new BadGatewayException('upstream secret'));
    expect(badGateway.status).toBe(502);
    expect(badGateway.body).toEqual({
      defined: false,
      code: 'INTERNAL_SERVER_ERROR',
      message: COMMON_ERRORS.INTERNAL_SERVER_ERROR.message,
    });

    const crash = handler.resolveHttpError(new Error('raw sql error'));
    expect(crash.status).toBe(500);
    expect(crash.body).toEqual({
      defined: false,
      code: 'INTERNAL_SERVER_ERROR',
      message: COMMON_ERRORS.INTERNAL_SERVER_ERROR.message,
    });
    expectStrictOrpcErrorJsonKeys(crash.body);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('writeNodeErrorResponse 在 HTTP/1.1 413/415 时附带 Connection: close 并输出标准 JSON', () => {
    const { handler } = createHarness();
    const headers = new Map<string, string>();
    let endedBody = '';
    const res = {
      statusCode: 200,
      setHeader: (name: string, value: string) => {
        headers.set(name.toLowerCase(), value);
      },
      end: (chunk: string) => {
        endedBody = chunk;
      },
    } as unknown as ServerResponse;
    const req = { httpVersionMajor: 1 } as unknown as IncomingMessage;

    handler.writeNodeErrorResponse(req, res, new AppError('PAYLOAD_TOO_LARGE'));

    expect(res.statusCode).toBe(413);
    expect(headers.get('connection')).toBe('close');
    expect(headers.get('content-type')).toBe('application/json; charset=utf-8');
    const parsed = JSON.parse(endedBody) as Record<string, unknown>;
    expect(parsed).toEqual({
      defined: true,
      code: 'PAYLOAD_TOO_LARGE',
      message: COMMON_ERRORS.PAYLOAD_TOO_LARGE.message,
    });
    expectStrictOrpcErrorJsonKeys(parsed);
  });
});
