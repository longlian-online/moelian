import { DynamicModule, Module } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { ScheduleModule } from '@nestjs/schedule';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import type { AppConfigModuleOptions } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DbModule } from '#infra/db/db.module.ts';
import { DocsModule } from '#infra/docs/docs.module.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { HealthModule } from '#infra/health/health.module.ts';
import { LockModule } from '#infra/lock/lock.module.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { createRequestTelemetryMiddleware } from '#infra/observability/request-telemetry.middleware.ts';
import { AppOrpcModule } from '#infra/orpc/orpc.module.ts';
import { RedisModule } from '#infra/redis/redis.module.ts';
import { SchedulerModule } from '#infra/scheduler/scheduler.module.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';
import { SystemModule } from '#infra/system/system.module.ts';
import { CleanupModule } from '#jobs/cleanup/cleanup.module.ts';
import { RecommendationHeatModule } from '#jobs/recommendation-heat/recommendation-heat.module.ts';
import { WorkMetricsModule } from '#jobs/work-metrics/work-metrics.module.ts';
import { AdminsModule } from '#modules/admins/admins.module.ts';
import { AnalyticsModule } from '#modules/analytics/analytics.module.ts';
import { AppConfigsModule } from '#modules/app-configs/app-configs.module.ts';
import { AuthModule } from '#modules/auth/auth.module.ts';
import { ChaptersModule } from '#modules/chapters/chapters.module.ts';
import { FeedbacksModule } from '#modules/feedbacks/feedbacks.module.ts';
import { JobsModule } from '#modules/jobs/jobs.module.ts';
import { ReaderClassificationsModule } from '#modules/reader-classifications/reader-classifications.module.ts';
import { RecommendationsModule } from '#modules/recommendations/recommendations.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { SitemapModule } from '#modules/sitemap/sitemap.module.ts';
import { TagsModule } from '#modules/tags/tags.module.ts';
import { WorksModule } from '#modules/works/works.module.ts';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ObservabilityModule,
    ErrorsModule,
    DbModule,
    RedisModule,
    LockModule,
    SchedulerModule,
    StorageModule,
    AppOrpcModule,
    SecurityModule,
    DocsModule,
    HealthModule,
    SystemModule,
    ResourcesModule,
    SessionsModule,
    SitemapModule,
    TagsModule,
    AdminsModule,
    AuthModule,
    AnalyticsModule,
    AppConfigsModule,
    WorksModule,
    ChaptersModule,
    FeedbacksModule,
    JobsModule,
    ReaderClassificationsModule,
    RecommendationsModule,
    CleanupModule,
    RecommendationHeatModule,
    WorkMetricsModule,
  ],
})
export class AppModule {
  static forRoot(options?: AppConfigModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [AppConfigModule.forRoot(options)],
    };
  }
}

export const configureApiApp = (app: NestNodeApplication, config: AppConfigService): void => {
  const logger = app.get(AppLoggerService);
  app.useLogger(logger);
  app.useSecurityHeaders();
  app.use(createRequestTelemetryMiddleware(logger));

  const allowedOriginSet = new Set(config.cors.allowedOrigins);
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      // 无 Origin 头属于同源服务端/CLI/探针请求，直接放行；浏览器跨域请求严格按白名单放行。
      if (!origin || allowedOriginSet.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    exposedHeaders: ['Retry-After', 'X-Request-Id'],
  });
  app.enableShutdownHooks();
};
