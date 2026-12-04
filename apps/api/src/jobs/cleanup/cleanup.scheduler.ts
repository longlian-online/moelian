import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { SITE_TIME_ZONE } from '@moelian/contracts/common';

import { AppConfigService } from '../../infra/config/app-config.service.ts';
import { AppLoggerService } from '../../infra/observability/logger.service.ts';
import { ResourcesService } from '../../modules/resources/resources.service.ts';
import { SessionsService } from '../../modules/sessions/sessions.service.ts';
import { UploadsService } from '../../modules/uploads/uploads.service.ts';

export interface CleanupRunResult {
  readonly uploadsCleaned: number;
  readonly resourcesCleaned: number;
  readonly sessionsCleaned: number;
  readonly failures: Array<'uploads' | 'resources' | 'sessions'>;
}

@Injectable()
export class CleanupScheduler {
  constructor(
    private readonly config: AppConfigService,
    private readonly uploadsService: UploadsService,
    private readonly resourcesService: ResourcesService,
    private readonly sessionsService: SessionsService,
    private readonly logger: AppLoggerService,
  ) {}

  @Cron('0 0 1 * * *', {
    name: 'moelian-daily-cleanup',
    timeZone: SITE_TIME_ZONE,
  })
  async handleDailyCleanup(): Promise<CleanupRunResult | null> {
    if (!this.config.cleanup.cronEnabled) {
      return null;
    }
    return this.runCleanup();
  }

  async runCleanup(): Promise<CleanupRunResult> {
    this.logger.info('开始执行定时清理任务', { event: 'cleanup.run.started' });

    let uploadsCleaned = 0;
    let resourcesCleaned = 0;
    let sessionsCleaned = 0;
    const failures: Array<'uploads' | 'resources' | 'sessions'> = [];

    try {
      uploadsCleaned = await this.uploadsService.cleanExpiredUploads();
    } catch (error: unknown) {
      failures.push('uploads');
      this.logger.warn('过期上传批次清理失败', { event: 'cleanup.uploads.failed', error });
    }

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
      uploads_cleaned: uploadsCleaned,
      resources_cleaned: resourcesCleaned,
      sessions_cleaned: sessionsCleaned,
      failures,
    });

    return {
      uploadsCleaned,
      resourcesCleaned,
      sessionsCleaned,
      failures,
    };
  }
}
