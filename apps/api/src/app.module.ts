import { DynamicModule, Module } from '@nestjs/common';
import type {
  CorsOptions,
  CorsOptionsDelegate,
} from '@nestjs/common/interfaces/external/cors-options.interface.js';
import type { NestNodeApplication, NodeRequest } from '@nestjs/platform-node';
import { ScheduleModule } from '@nestjs/schedule';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import type { AppConfigModuleOptions } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DbModule } from '#infra/db/db.module.ts';
import { DocsModule } from '#infra/docs/docs.module.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { HealthModule } from '#infra/health/health.module.ts';
import { LockModule } from '#infra/lock/lock.module.ts';
import { MailModule } from '#infra/mail/mail.module.ts';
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
import { FeaturedModule } from '#modules/featured/featured.module.ts';
import { FeedbacksModule } from '#modules/feedbacks/feedbacks.module.ts';
import { JobsModule } from '#modules/jobs/jobs.module.ts';
import { RateLimitsModule } from '#modules/rate-limits/rate-limits.module.ts';
import { ReaderClassificationsModule } from '#modules/reader-classifications/reader-classifications.module.ts';
import { RecommendationsModule } from '#modules/recommendations/recommendations.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { SitemapModule } from '#modules/sitemap/sitemap.module.ts';
import { TagsModule } from '#modules/tags/tags.module.ts';
import { UserAuthModule } from '#modules/user-auth/user-auth.module.ts';
import { UserShelfModule } from '#modules/user-shelf/user-shelf.module.ts';
import { UsersModule } from '#modules/users/users.module.ts';
import { VerificationModule } from '#modules/verification/verification.module.ts';
import { WorksModule } from '#modules/works/works.module.ts';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ObservabilityModule,
    ErrorsModule,
    DbModule,
    RedisModule,
    LockModule,
    MailModule,
    SchedulerModule,
    StorageModule,
    AppOrpcModule,
    SecurityModule,
    DocsModule,
    HealthModule,
    SystemModule,
    ResourcesModule,
    SessionsModule,
    VerificationModule,
    UsersModule,
    UserAuthModule,
    UserShelfModule,
    SitemapModule,
    TagsModule,
    AdminsModule,
    AuthModule,
    AnalyticsModule,
    AppConfigsModule,
    WorksModule,
    ChaptersModule,
    FeaturedModule,
    FeedbacksModule,
    JobsModule,
    RateLimitsModule,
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

const CORS_EXPOSED_HEADERS = ['Retry-After', 'X-Request-Id'];
const CORS_MAX_AGE_SECONDS = 86_400;

const matchesRoutePrefix = (path: string, prefix: string): boolean =>
  path === prefix || path.startsWith(`${prefix}/`);

const resolveRequestPath = (req: NodeRequest): string => {
  if (req.path.length > 0) {
    return req.path;
  }
  const queryIndex = req.originalUrl.indexOf('?');
  return queryIndex >= 0 ? req.originalUrl.slice(0, queryIndex) : req.originalUrl || '/';
};

const createCorsOptionsDelegate = (config: AppConfigService): CorsOptionsDelegate<NodeRequest> => {
  const mainOriginSet = new Set(config.cors.mainAllowedOrigins);
  const adminOriginSet = new Set(config.cors.adminAllowedOrigins);
  const publicOriginSet = new Set([...mainOriginSet, ...adminOriginSet]);

  return (req, callback) => {
    const path = resolveRequestPath(req);
    const rawOrigin = req.headers.origin;
    const origin = typeof rawOrigin === 'string' ? rawOrigin : undefined;

    let allowedSet = publicOriginSet;
    let allowCredentials = false;
    if (matchesRoutePrefix(path, '/user')) {
      allowedSet = mainOriginSet;
      allowCredentials = true;
    } else if (matchesRoutePrefix(path, '/auth') || matchesRoutePrefix(path, '/admin')) {
      allowedSet = adminOriginSet;
      allowCredentials = true;
    }

    // 无 Origin 属于服务端/CLI/探针请求直接放行；浏览器跨域请求按路由域隔离凭据白名单。
    const allowed = !origin || allowedSet.has(origin);
    const options: CorsOptions = {
      origin: allowed,
      credentials: allowed && allowCredentials,
      exposedHeaders: CORS_EXPOSED_HEADERS,
      maxAge: CORS_MAX_AGE_SECONDS,
    };
    callback(null, options);
  };
};

export const configureApiApp = (app: NestNodeApplication, config: AppConfigService): void => {
  const logger = app.get(AppLoggerService);
  app.useLogger(logger);
  app.useSecurityHeaders();
  app.use(createRequestTelemetryMiddleware(logger));

  if (config.cors.usedLegacyCorsFallback) {
    logger.warn(
      '检测到旧环境变量 CORS_ALLOWED_ORIGINS，请尽快拆分为 MAIN_ALLOWED_ORIGINS 与 ADMIN_ALLOWED_ORIGINS',
      { event: 'cors.legacy_fallback' },
    );
  }

  app.enableCors(createCorsOptionsDelegate(config));
  app.enableShutdownHooks();
};
