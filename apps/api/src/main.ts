import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { formatCliHelp, parseCliArgs } from '#infra/config/cli-args.ts';
import { loadLocalEnv } from '#infra/config/env-loader.ts';
import { parseEnv } from '#infra/config/env.schema.ts';
import { DOCS_ROUTE, OPENAPI_ROUTE } from '#infra/docs/docs.controller.ts';
import { HEALTHZ_ROUTE } from '#infra/health/health.controller.ts';
import { formatDisplayBaseUrl, logStartupError } from '#infra/observability/dev-console.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import { AppModule, configureApiApp } from './app.module.ts';
import { getTelemetryState } from './instrumentation.ts';

const BOOT_STARTED_AT = performance.now();

const resolveActiveOtelSignals = (): ReadonlyArray<string> => {
  const telemetry = getTelemetryState();
  const signals: Array<string> = [];
  if (telemetry.logsEnabled) signals.push('logs');
  if (telemetry.tracesEnabled) signals.push('traces');
  if (telemetry.metricsEnabled) signals.push('metrics');
  return signals;
};

const bootstrap = async (): Promise<void> => {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    process.stdout.write(`${formatCliHelp()}\n`);
    return;
  }

  loadLocalEnv();
  const initialConfig = parseEnv({
    ...process.env,
    ...cli.envOverrides,
  });
  const rawTrustProxy = initialConfig.api.trustProxy;
  const trustProxy: boolean | string | Array<string> =
    typeof rawTrustProxy === 'boolean' || typeof rawTrustProxy === 'string'
      ? rawTrustProxy
      : [...rawTrustProxy];
  const adapter = new NodeAdapter({
    trustProxy,
  });

  // 关闭默认全局 bodyParser：oRPC 自行惰性解析请求流，受保护端点由 BoundedJsonMiddleware 先做 413/415 流式校验。
  const app = await NestFactory.create(AppModule.forRoot({ config: initialConfig }), adapter, {
    bodyParser: false,
    bufferLogs: true,
  });

  const config = app.get(AppConfigService);
  configureApiApp(app, config);

  await app.listen(config.api.port, config.api.host);
  const logger = app.get(AppLoggerService);
  const { url: baseUrl, bindHint } = formatDisplayBaseUrl(config.api.host, config.api.port);
  const displayUrl = config.api.publicUrl ?? baseUrl;
  const startupMs = Math.max(0, Math.round(performance.now() - BOOT_STARTED_AT));

  logger.info('Moelian API 服务已启动', {
    event: 'api.started',
    host: config.api.host,
    port: config.api.port,
    url: baseUrl,
    ...(config.api.publicUrl ? { public_url: config.api.publicUrl } : {}),
    ...(bindHint ? { bind_hint: bindHint } : {}),
    health_url: `${displayUrl}/${HEALTHZ_ROUTE}`,
    ...(config.docs.enabled
      ? {
          docs_url: `${displayUrl}/${DOCS_ROUTE}`,
          openapi_url: `${displayUrl}/${OPENAPI_ROUTE}`,
        }
      : {}),
    node_env: config.nodeEnv,
    storage_driver: config.storage.driver,
    docs_enabled: config.docs.enabled,
    cron_enabled: config.cron.enabled,
    otel_signals: resolveActiveOtelSignals(),
    startup_ms: startupMs,
  });
};

try {
  await bootstrap();
} catch (error: unknown) {
  logStartupError(error);
  process.exitCode = 1;
}
