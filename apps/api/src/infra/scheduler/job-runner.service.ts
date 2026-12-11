import { BeforeApplicationShutdown, Injectable } from '@nestjs/common';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { uuidv7 } from 'uuidv7';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DistributedLockService } from '#infra/lock/distributed-lock.service.ts';
import type { LockHandle } from '#infra/lock/distributed-lock.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import { DEFAULT_JOB_LOCK_TTL_SEC } from './job-registry.service.ts';
import type { ScheduledJobSpec } from './job-registry.service.ts';

const DEFAULT_SHUTDOWN_GRACE_MS = 20_000;
const SCHEDULER_TRACER = trace.getTracer('moelian.scheduler');

type JobTriggerSource = 'cron' | 'manual';

export interface JobExecutionOptions {
  readonly trigger: JobTriggerSource;
  readonly runAt: Date;
  readonly operatorId?: number;
}

type JobSkipReason = 'locked' | 'lock_error' | 'shutting_down';

export type JobExecutionResult<TResult = unknown> =
  | { readonly status: 'disabled' }
  | {
      readonly status: 'skipped';
      readonly reason: JobSkipReason;
      readonly runId: string;
      readonly runAt: Date;
      readonly durationMs: number;
    }
  | {
      readonly status: 'completed';
      readonly runId: string;
      readonly runAt: Date;
      readonly durationMs: number;
      readonly result: TResult;
    }
  | {
      readonly status: 'failed';
      readonly runId: string;
      readonly runAt: Date;
      readonly durationMs: number;
    };

@Injectable()
export class JobRunnerService implements BeforeApplicationShutdown {
  private readonly inFlight = new Set<Promise<unknown>>();
  private shuttingDown = false;

  constructor(
    private readonly config: AppConfigService,
    private readonly lockService: DistributedLockService,
    private readonly logger: AppLoggerService,
  ) {}

  execute<TResult>(
    spec: ScheduledJobSpec<TResult>,
    options: JobExecutionOptions,
  ): Promise<JobExecutionResult<TResult>> {
    if (options.trigger === 'cron' && !this.config.cron.enabled) {
      return Promise.resolve({ status: 'disabled' });
    }

    const runId = uuidv7();
    if (this.shuttingDown) {
      this.logger.info('服务正在停机，跳过定时任务执行', {
        event: 'job.skipped_shutting_down',
        job_name: spec.name,
        run_id: runId,
        trigger: options.trigger,
      });
      return Promise.resolve({
        status: 'skipped',
        reason: 'shutting_down',
        runId,
        runAt: options.runAt,
        durationMs: 0,
      });
    }

    const execution = this.trackExecution(spec, options, runId);
    return execution;
  }

  private async trackExecution<TResult>(
    spec: ScheduledJobSpec<TResult>,
    options: JobExecutionOptions,
    runId: string,
  ): Promise<JobExecutionResult<TResult>> {
    const execution = this.runWithSpan(spec, options, runId);
    this.inFlight.add(execution);
    try {
      return await execution;
    } finally {
      this.inFlight.delete(execution);
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.inFlight.size === 0) {
      return;
    }
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const graceTimeout = new Promise<void>((resolve) => {
      timeoutId = setTimeout(resolve, DEFAULT_SHUTDOWN_GRACE_MS);
    });
    try {
      await Promise.race([Promise.allSettled(this.inFlight), graceTimeout]);
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  }

  private runWithSpan<TResult>(
    spec: ScheduledJobSpec<TResult>,
    options: JobExecutionOptions,
    runId: string,
  ): Promise<JobExecutionResult<TResult>> {
    return SCHEDULER_TRACER.startActiveSpan(
      `job.${spec.name}`,
      {
        attributes: {
          'job.name': spec.name,
          'job.trigger': options.trigger,
          'job.run_id': runId,
        },
      },
      async (span): Promise<JobExecutionResult<TResult>> => {
        const lockKey = `job:${spec.name}`;
        const ttlSec = spec.ttlSec ?? DEFAULT_JOB_LOCK_TTL_SEC;
        let lockHandle: LockHandle | null = null;

        try {
          try {
            lockHandle = await this.lockService.tryAcquire({
              key: lockKey,
              ttlSec,
              ownerId: runId,
            });
          } catch (error: unknown) {
            span.recordException(error instanceof Error ? error : new Error(String(error)));
            span.setStatus({ code: SpanStatusCode.ERROR });
            this.logger.error('定时任务获取分布式锁失败，按 Fail-Closed 策略跳过执行', {
              event: 'job.lock_error',
              job_name: spec.name,
              run_id: runId,
              trigger: options.trigger,
              error,
            });
            return {
              status: 'skipped',
              reason: 'lock_error',
              runId,
              runAt: options.runAt,
              durationMs: 0,
            };
          }

          if (!lockHandle) {
            this.logger.info('定时任务已被其他实例持有锁，跳过本次执行', {
              event: 'job.skipped_locked',
              job_name: spec.name,
              run_id: runId,
              trigger: options.trigger,
            });
            return {
              status: 'skipped',
              reason: 'locked',
              runId,
              runAt: options.runAt,
              durationMs: 0,
            };
          }

          const baseMeta = {
            job_name: spec.name,
            run_id: runId,
            trigger: options.trigger,
            run_at: options.runAt.toISOString(),
            ...(options.operatorId !== undefined ? { operator_id: options.operatorId } : {}),
          };

          this.logger.info('开始执行定时任务', {
            event: 'job.started',
            ...baseMeta,
          });

          const startedAt = Date.now();
          try {
            const result = await spec.run(options.runAt);
            const durationMs = Date.now() - startedAt;
            this.logger.info('定时任务执行完成', {
              event: 'job.completed',
              ...baseMeta,
              duration_ms: durationMs,
              result,
            });
            return {
              status: 'completed',
              runId,
              runAt: options.runAt,
              durationMs,
              result,
            };
          } catch (error: unknown) {
            const durationMs = Date.now() - startedAt;
            span.recordException(error instanceof Error ? error : new Error(String(error)));
            span.setStatus({ code: SpanStatusCode.ERROR });
            this.logger.error('定时任务执行失败', {
              event: 'job.failed',
              ...baseMeta,
              duration_ms: durationMs,
              error,
            });
            if (options.trigger === 'manual') {
              throw error;
            }
            return {
              status: 'failed',
              runId,
              runAt: options.runAt,
              durationMs,
            };
          }
        } finally {
          if (lockHandle) {
            try {
              await lockHandle.release();
            } catch (error: unknown) {
              this.logger.warn('定时任务释放分布式锁失败，等待 TTL 自动过期', {
                event: 'job.lock_release_failed',
                job_name: spec.name,
                run_id: runId,
                error,
              });
            }
          }
          span.end();
        }
      },
    );
  }
}
