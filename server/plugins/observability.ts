import { getResponseStatus, setResponseHeader } from 'h3';
import { initializeLogs, shutdownLogs } from '../../observability/logs.mjs';
import logger from '../lib/winston';
import { beginRequestLog, requestLogFields } from '../lib/log-fields';

export default defineNitroPlugin((nitroApp) => {
	// 显式配置日志传输通道，无需修改模块加载行为，同时支持开发环境启动。
	initializeLogs();
	nitroApp.hooks.hook('request', (event) => {
		setResponseHeader(event, 'X-Request-Id', beginRequestLog(event).requestId);
	});
	nitroApp.hooks.hook('error', (error, { event }) => {
		if (event) {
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
		const businessCode = body && typeof body === 'object' && 'code' in body
			&& typeof body.code === 'number' ? body.code : request.businessCode;
		logger.info('请求完成', {
			event: 'http.request.completed',
			...requestLogFields(event),
			status_code: getResponseStatus(event),
			business_code: businessCode,
			duration_ms: Math.round((performance.now() - request.startedAt) * 100) / 100,
		});
	});
	nitroApp.hooks.hook('close', shutdownLogs);
});
