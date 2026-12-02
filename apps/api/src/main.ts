import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { AppModule, configureApiApp } from './app.module.ts';
import { AppConfigService } from './infra/config/app-config.module.ts';
import { loadLocalEnv } from './infra/config/env-loader.ts';
import { parseEnv } from './infra/config/env.schema.ts';
import { AppLoggerService } from './infra/observability/logger.service.ts';

const bootstrap = async (): Promise<void> => {
  loadLocalEnv();
  const initialConfig = parseEnv(process.env);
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
  logger.info('Moelian API 服务已启动', {
    event: 'api.started',
    host: config.api.host,
    port: config.api.port,
    node_env: config.nodeEnv,
    docs_enabled: config.docs.enabled,
  });
};

try {
  await bootstrap();
} catch (error: unknown) {
  process.stderr.write(
    `[api] 启动失败: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
}
