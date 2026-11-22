import type { EventHandler, EventHandlerRequest, H3Event } from 'h3';
import { ZodError } from 'zod';

import logger from '~/server/lib/winston';
import { ErrorMap } from '~~/shared/errors';

import { beginRequestLog, requestLogFields } from '../lib/log-fields';
import { recordRequestException } from '../lib/request-telemetry';
import { BusinessException, PARAMS_ERROR } from '../types/business_exception';

export interface WrappedSuccessResponse<D> {
  code: 0;
  message: 'OK';
  data: Awaited<D>;
}

export interface WrappedErrorResponse {
  code: number;
  message: string;
}

export type WrappedResponse<D> = WrappedSuccessResponse<D> | WrappedErrorResponse;

export const defineWrappedResponseHandler = <T extends EventHandlerRequest, D>(
  handler: EventHandler<T, D>,
): EventHandler<T, Promise<WrappedResponse<D>>> =>
  defineEventHandler<T, Promise<WrappedResponse<D>>>(async (event) => {
    try {
      const response = await handler(event);
      // return camelize({
      // 	code: 0,
      // 	message: 'OK',
      // 	data: response,
      // });
      return {
        code: 0,
        message: 'OK',
        data: response,
      };
    } catch (err) {
      const request = beginRequestLog(event);
      if (err instanceof ZodError) {
        request.businessCode = 1;
        return {
          code: 1,
          message: err.issues[0]?.message ?? ErrorMap.PARAMS_ERROR.message,
        };
      }
      if (err instanceof BusinessException) {
        request.businessCode = err.code;
        return {
          code: err.code,
          message: err.message,
        };
      }

      const { code, message } = ErrorMap.SYSTEM_ERROR;
      request.businessCode = code;
      request.errorLogged = true;
      recordRequestException(event, err);
      logger.error('请求处理失败', {
        event: 'http.request.error',
        ...requestLogFields(event),
        error: err instanceof Error ? err : new Error('抛出了非 Error 异常'),
      });
      return {
        code,
        message,
      };
    }
  });

export const getId = (event: H3Event) => {
  const params = getRouterParams(event);
  const id = Number(params['id']);
  if (!id) {
    throw new PARAMS_ERROR();
  }
  return id;
};
// const toCamelCase = (str: string) =>
// 	str.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

// const camelize = (data: unknown): unknown => {
// 	if (Array.isArray(data)) {
// 		return data.map(camelize);
// 	}
// 	if (data !== null && typeof data === 'object') {
// 		return Object.fromEntries(
// 			Object.entries(data).map(([key, value]) => [
// 				toCamelCase(key),
// 				camelize(value)
// 			]),
// 		);
// 	}
// 	return data;
// };
