import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ReaderCodesService } from '#modules/readers/reader-codes.service.ts';
import { ReaderSessionsService } from '#modules/readers/reader-sessions.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

type CleanupFailureTarget = 'resources' | 'sessions' | 'readerSessions' | 'readerCodes';

export interface CleanupRunResult {
  resourcesCleaned: number;
  sessionsCleaned: number;
  readerSessionsCleaned: number;
  readerCodesCleaned: number;
  failures: Array<CleanupFailureTarget>;
}

@Injectable()
export class CleanupScheduler {
  constructor(
    private readonly config: AppConfigService,
    private readonly resourcesService: ResourcesService,
    private readonly sessionsService: SessionsService,
    private readonly readerSessionsService: ReaderSessionsService,
    private readonly readerCodesService: ReaderCodesService,
    private readonly logger: AppLoggerService,
  ) {}

  @Cron('0 0 1 * * *', {
    name: 'moelian-daily-cleanup',
    timeZone: SITE_TIME_ZONE,
  })
  async handleDailyCleanup(): Promise<CleanupRunResult | null> {
    if (!this.config.cron.enabled) {
      return null;
    }
    return this.runCleanup();
  }

  async runCleanup(): Promise<CleanupRunResult> {
    this.logger.info('开始执行定时清理任务', { event: 'cleanup.run.started' });

    let resourcesCleaned = 0;
    let sessionsCleaned = 0;
    let readerSessionsCleaned = 0;
    let readerCodesCleaned = 0;
    const failures: Array<CleanupFailureTarget> = [];

    try {
      resourcesCleaned = await this.resourcesService.cleanExpiredResources();
    } catch (error: unknown) {
      failures.push('resources');
      this.logger.warn('过期资源清理失败', { event: 'cleanup.resources.failed', error });
    }

    try {
      sessionsCleaned = await this.sessionsService.cleanExpired();
    } catch (error: unknown) {
      failures.push('sessions');
      this.logger.warn('过期刷新会话清理失败', { event: 'cleanup.sessions.failed', error });
    }

    try {
      readerSessionsCleaned = await this.readerSessionsService.cleanExpired();
    } catch (error: unknown) {
      failures.push('readerSessions');
      this.logger.warn('过期读者会话清理失败', { event: 'cleanup.reader_sessions.failed', error });
    }

    try {
      readerCodesCleaned = await this.readerCodesService.cleanExpired();
    } catch (error: unknown) {
      failures.push('readerCodes');
      this.logger.warn('过期读者验证码清理失败', { event: 'cleanup.reader_codes.failed', error });
    }

    this.logger.info('定时清理任务执行完成', {
      event: 'cleanup.run.completed',
      resources_cleaned: resourcesCleaned,
      sessions_cleaned: sessionsCleaned,
      reader_sessions_cleaned: readerSessionsCleaned,
      reader_codes_cleaned: readerCodesCleaned,
      failures,
    });

    return {
      resourcesCleaned,
      sessionsCleaned,
      readerSessionsCleaned,
      readerCodesCleaned,
      failures,
    };
  }
}
