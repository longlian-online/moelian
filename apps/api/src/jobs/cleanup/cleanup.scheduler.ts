import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

export interface CleanupRunResult {
  readonly resourcesCleaned: number;
  readonly sessionsCleaned: number;
  readonly failures: Array<'resources' | 'sessions'>;
}

@Injectable()
export class CleanupScheduler {
  constructor(
    private readonly config: AppConfigService,
    private readonly resourcesService: ResourcesService,
    private readonly sessionsService: SessionsService,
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
    const failures: Array<'resources' | 'sessions'> = [];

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

    this.logger.info('定时清理任务执行完成', {
      event: 'cleanup.run.completed',
      resources_cleaned: resourcesCleaned,
      sessions_cleaned: sessionsCleaned,
      failures,
    });

    return {
      resourcesCleaned,
      sessionsCleaned,
      failures,
    };
  }
}
