import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import { UsersService } from '#modules/users/users.service.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

type CleanupFailureTarget = 'resources' | 'sessions' | 'userSessions' | 'userCodes';

export interface CleanupRunResult {
  resourcesCleaned: number;
  sessionsCleaned: number;
  userSessionsCleaned: number;
  userCodesCleaned: number;
  failures: Array<CleanupFailureTarget>;
}

@Injectable()
export class CleanupScheduler {
  constructor(
    private readonly config: AppConfigService,
    private readonly resourcesService: ResourcesService,
    private readonly sessionsService: SessionsService,
    private readonly userSessionsService: UserSessionsService,
    private readonly usersService: UsersService,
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
    let userSessionsCleaned = 0;
    let userCodesCleaned = 0;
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
      userSessionsCleaned = await this.userSessionsService.cleanExpired();
    } catch (error: unknown) {
      failures.push('userSessions');
      this.logger.warn('过期用户会话清理失败', { event: 'cleanup.user_sessions.failed', error });
    }

    try {
      userCodesCleaned = await this.usersService.cleanExpiredCodes();
    } catch (error: unknown) {
      failures.push('userCodes');
      this.logger.warn('过期用户验证码清理失败', { event: 'cleanup.user_codes.failed', error });
    }

    this.logger.info('定时清理任务执行完成', {
      event: 'cleanup.run.completed',
      resources_cleaned: resourcesCleaned,
      sessions_cleaned: sessionsCleaned,
      user_sessions_cleaned: userSessionsCleaned,
      user_codes_cleaned: userCodesCleaned,
      failures,
    });

    return {
      resourcesCleaned,
      sessionsCleaned,
      userSessionsCleaned,
      userCodesCleaned,
      failures,
    };
  }
}
