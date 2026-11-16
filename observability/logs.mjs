import { logs } from '@opentelemetry/api-logs';
import { envDetector, resourceFromAttributes } from '@opentelemetry/resources';
import { LoggerProvider, BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';

// Nitro 可能将此入口再次打包，因此与预加载入口共享同一个日志提供器。
const stateKey = Symbol.for('moelian.otel.logs');

export function initializeLogs() {
	if (globalThis[stateKey]) return globalThis[stateKey];
	const enabled = process.env.OTEL_SDK_DISABLED !== 'true'
		&& process.env.OTEL_LOGS_EXPORTER === 'otlp';
	if (!enabled) return;
	// 部署时必须显式指定导出地址，避免默认向本机发送日志。
	if (!process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT && !process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
		console.warn('[otel] 未设置 OTLP 日志端点，保留 Console 日志');
		return;
	}
	try {
		const provider = new LoggerProvider({
			resource: resourceFromAttributes({
				'service.name': 'moelian',
				...envDetector.detect().attributes,
			}),
			processors: [new BatchLogRecordProcessor(new OTLPLogExporter({
				timeoutMillis: 3000,
			}), {
				maxQueueSize: 2048,
				maxExportBatchSize: 256,
				scheduledDelayMillis: 1000,
				exportTimeoutMillis: 5000,
			})],
		});
		logs.setGlobalLoggerProvider(provider);
		globalThis[stateKey] = { provider, shutdown: undefined };
		return globalThis[stateKey];
	} catch {
		console.warn('[otel] 日志导出初始化失败，保留 Console 日志');
	}
}

export async function shutdownLogs() {
	const state = globalThis[stateKey];
	if (!state) return;
	state.shutdown ??= state.provider.shutdown().catch(() => {
		console.warn('[otel] 退出时未能完成日志刷新');
	});
	await state.shutdown;
}

initializeLogs();
