import { getResponseStatus, isError, setResponseHeader } from 'h3';

import { initializeTelemetry, shutdownTelemetry } from '../../observability/telemetry.mjs';
import { beginRequestLog, requestLogFields } from '../lib/log-fields';
import {
  createRequestTelemetry,
  observeBusinessCode,
  recordRequestException,
  syncRequestSpan,
} from '../lib/request-telemetry';
import logger from '../lib/winston';

export default defineNitroPlugin((nitroApp) => {
  const telemetry = initializeTelemetry();
  const requests = createRequestTelemetry(telemetry.meter);
  nitroApp.hooks.hook('request', (event) => {
    setResponseHeader(event, 'X-Request-Id', beginRequestLog(event).requestId);
    requests.start(event);
  });
  nitroApp.hooks.hook('beforeResponse', (event, response) => {
    observeBusinessCode(event, response.body);
  });
  nitroApp.hooks.hook('error', (error, { event }) => {
    if (event) {
      if (!isError(error) || error.statusCode >= 500) recordRequestException(event, error);
      syncRequestSpan(event);
      const request = beginRequestLog(event);
      if (request.errorLogged) return;
      request.errorLogged = true;
    }
    logger.error('服务端请求或运行时异常', {
      event: 'server.error',
      ...(event ? requestLogFields(event) : {}),
      error,
    });
  });
  nitroApp.hooks.hook('afterResponse', (event, response) => {
    const request = event.context.requestLog;
    if (!request) return;
    const body = response?.body;
    const businessCode =
      body && typeof body === 'object' && 'code' in body && typeof body.code === 'number'
        ? body.code
        : request.businessCode;
    logger.info('请求完成', {
      event: 'http.request.completed',
      ...requestLogFields(event),
      status_code: getResponseStatus(event),
      business_code: businessCode,
      duration_ms: Math.round((performance.now() - request.startedAt) * 100) / 100,
    });
  });
  nitroApp.hooks.hook('close', shutdownTelemetry);
});
