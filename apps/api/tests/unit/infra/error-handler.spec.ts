import type { IncomingMessage, ServerResponse } from 'node:http';

import { BadGatewayException, MethodNotAllowedException, NotFoundException } from '@nestjs/common';
import { ORPCHttpException } from '@orpc/nest';
import { ORPCError } from '@orpc/server';
import { describe, expect, it, vi } from 'vitest';

import {
  COMMON_ERRORS,
  DOMAIN_ERRORS,
  INTERNAL_SERVER_ERROR_CODE,
  INTERNAL_SERVER_ERROR_MESSAGE,
  resolveErrorStatus,
} from '@moelian/contracts/errors';

import { AppError } from '../../../src/infra/errors/app-error.ts';
import { ErrorHandlerService } from '../../../src/infra/errors/error-handler.service.ts';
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
  it('按契约默认文案与 ERROR_STATUS_MAP 构造 AppError 并经 translateForOrpc 转换', () => {
    const { handler } = createHarness();
    const conflict = new AppError('WORK_TITLE_CONFLICT');
    expect(conflict.code).toBe('WORK_TITLE_CONFLICT');
    expect(conflict.status).toBe(409);
    expect(conflict.message).toBe(DOMAIN_ERRORS.WORK_TITLE_CONFLICT.message);

    const expired = new AppError('UPLOAD_BATCH_EXPIRED', '批次已失效', {
      data: { attemptsRemaining: 3 },
    });
    expect(expired.status).toBe(410);
    expect(expired.message).toBe('批次已失效');

    const orpcError = handler.translateForOrpc(expired);
    expect(orpcError).toBeInstanceOf(ORPCError);
    expect(orpcError.code).toBe('UPLOAD_BATCH_EXPIRED');
    expect(orpcError.message).toBe('批次已失效');
    expect(orpcError.data).toEqual({ attemptsRemaining: 3 });
    expect(resolveErrorStatus(orpcError.code)).toBe(410);
  });

  it('translateForOrpc 对 4xx 仅写 errorCode 不报警，对未知异常与未定义 5xx ORPCError 统一脱敏且只记录一次', () => {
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
      expect(translated.code).toBe(INTERNAL_SERVER_ERROR_CODE);
      expect(translated.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
      expect(translated.cause).toBe(boom);
      expect(serverCtx.errorCode).toBe(INTERNAL_SERVER_ERROR_CODE);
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

    const outputFailCtx = createRequestContext('GET');
    const upstreamOrpc500 = new ORPCError('INTERNAL_SERVER_ERROR', {
      message: 'Output validation failed: secret column',
      data: { raw: 'leak' },
    });
    requestContextStorage.run(outputFailCtx, () => {
      const translated = handler.translateForOrpc(upstreamOrpc500);
      expect(translated.code).toBe(INTERNAL_SERVER_ERROR_CODE);
      expect(translated.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
      expect(translated.data).toBeUndefined();
      expect(translated.cause).toBe(upstreamOrpc500);
      expect(outputFailCtx.systemError).toBe(true);
    });
  });

  it('resolveHttpError 区分已建模错误与框架 404/405（不污染 errorCode/business_rejection）并脱敏 5xx', () => {
    const { handler, error } = createHarness();

    const authCtx = createRequestContext('GET');
    requestContextStorage.run(authCtx, () => {
      const unauth = handler.resolveHttpError(new AppError('UNAUTHORIZED'));
      expect(unauth.status).toBe(401);
      expect(unauth.body).toEqual({
        defined: true,
        code: 'UNAUTHORIZED',
        message: COMMON_ERRORS.UNAUTHORIZED.message,
      });
      expectStrictOrpcErrorJsonKeys(unauth.body);
      expect(authCtx.errorCode).toBe('UNAUTHORIZED');
    });

    const missingCtx = createRequestContext('GET');
    requestContextStorage.run(missingCtx, () => {
      const notFound = handler.resolveHttpError(new NotFoundException('Cannot GET /missing'));
      expect(notFound.status).toBe(404);
      expect(notFound.body).toEqual({
        defined: false,
        code: 'NOT_FOUND',
        message: COMMON_ERRORS.NOT_FOUND.message,
      });
      expectStrictOrpcErrorJsonKeys(notFound.body);
      expect(missingCtx.errorCode).toBeUndefined();
    });

    const methodCtx = createRequestContext('PATCH');
    requestContextStorage.run(methodCtx, () => {
      const methodNotAllowed = handler.resolveHttpError(new MethodNotAllowedException());
      expect(methodNotAllowed.status).toBe(405);
      expect(methodNotAllowed.body).toEqual({
        defined: false,
        code: 'METHOD_NOT_SUPPORTED',
        message: '不支持的请求方法',
      });
      expect(methodCtx.errorCode).toBeUndefined();
    });

    const orpc502 = handler.resolveHttpError(
      new ORPCError('BAD_GATEWAY', { message: 'upstream secret', data: { host: 'internal' } }),
    );
    expect(orpc502.status).toBe(502);
    expect(orpc502.body).toEqual({
      defined: false,
      code: INTERNAL_SERVER_ERROR_CODE,
      message: INTERNAL_SERVER_ERROR_MESSAGE,
    });
    expectStrictOrpcErrorJsonKeys(orpc502.body);

    const badGateway = handler.resolveHttpError(new BadGatewayException('upstream secret'));
    expect(badGateway.status).toBe(502);
    expect(badGateway.body).toEqual({
      defined: false,
      code: INTERNAL_SERVER_ERROR_CODE,
      message: INTERNAL_SERVER_ERROR_MESSAGE,
    });

    const crash = handler.resolveHttpError(new Error('raw sql error'));
    expect(crash.status).toBe(500);
    expect(crash.body).toEqual({
      defined: false,
      code: INTERNAL_SERVER_ERROR_CODE,
      message: INTERNAL_SERVER_ERROR_MESSAGE,
    });
    expectStrictOrpcErrorJsonKeys(crash.body);
    expect(error).toHaveBeenCalledTimes(3);
  });

  it('resolveOrpcHttpException 脱敏绕过 clientInterceptors 的 5xx ORPCHttpException', () => {
    const { handler, error } = createHarness();
    const bypassed = new ORPCHttpException(
      {
        defined: false,
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Output validation failed',
        data: { issues: ['secret'] },
      },
      500,
    );

    const ctx = createRequestContext('GET');
    requestContextStorage.run(ctx, () => {
      const resolved = handler.resolveOrpcHttpException(bypassed);
      expect(resolved.status).toBe(500);
      expect(resolved.body).toEqual({
        defined: false,
        code: INTERNAL_SERVER_ERROR_CODE,
        message: INTERNAL_SERVER_ERROR_MESSAGE,
      });
      expect(ctx.systemError).toBe(true);
      expect(error).toHaveBeenCalledTimes(1);
    });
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
