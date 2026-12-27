import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { LockNotAcquiredError, Locks } from '@nestjs/locks';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { uuidv7 } from 'uuidv7';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { AdminJobResultSummary, AdminJobSkipReason } from '@moelian/contracts/admin';

import type { RegisteredScheduledJobSpec } from './job-registry.service.ts';

const DEFAULT_SHUTDOWN_GRACE_MS = 20_000;
const SCHEDULER_TRACER = trace.getTracer('moelian.scheduler');

type JobTriggerSource = 'cron' | 'manual';

export interface JobExecutionOptions {
  trigger: JobTriggerSource;
  runAt: Date;
  operatorId?: number;
}

export type JobExecutionResult<TResult extends AdminJobResultSummary = AdminJobResultSummary> =
  | { status: 'disabled' }
  | {
      status: 'skipped';
      reason: AdminJobSkipReason;
      runId: string;
      runAt: Date;
      durationMs: number;
    }
  | {
      status: 'completed';
      runId: string;
      runAt: Date;
      durationMs: number;
      result: TResult;
    }
  | {
      status: 'failed';
      runId: string;
      runAt: Date;
      durationMs: number;
    };

@Injectable()
export class JobRunnerService implements OnModuleDestroy {
  private readonly inFlight = new Set<Promise<unknown>>();
  private shuttingDown = false;

  constructor(
    private readonly config: AppConfigService,
    private readonly locks: Locks,
    private readonly logger: AppLoggerService,
  ) {}

  execute<TResult extends AdminJobResultSummary>(
    spec: RegisteredScheduledJobSpec<TResult>,
    options: JobExecutionOptions,
  ): Promise<JobExecutionResult<TResult>> {
    if (options.trigger === 'cron' && !this.config.cron.enabled) {
      return Promise.resolve({ status: 'disabled' });
    }

    const runId = uuidv7();
    const baseMeta = this.buildBaseMeta(spec.name, runId, options);
    if (this.shuttingDown) {
      this.logger.info('服务正在停机，跳过定时任务执行', {
        event: 'job.skipped_shutting_down',
        ...baseMeta,
      });
      return Promise.resolve({
        status: 'skipped',
        reason: 'shutting_down',
        runId,
        runAt: options.runAt,
        durationMs: 0,
      });
    }

    return this.trackExecution(spec, options, runId, baseMeta);
  }

  // 在 onModuleDestroy 排空运行中任务，早于 Locks.beforeApplicationShutdown 与 DbModule/RedisModule.onApplicationShutdown。
  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    if (this.inFlight.size === 0) {
      return;
    }
    const { promise: graceTimeout, resolve } = Promise.withResolvers<void>();
    const timeoutId = setTimeout(resolve, DEFAULT_SHUTDOWN_GRACE_MS);
    try {
      await Promise.race([Promise.allSettled(this.inFlight), graceTimeout]);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private buildBaseMeta(jobName: string, runId: string, options: JobExecutionOptions) {
    return {
      job_name: jobName,
      run_id: runId,
      trigger: options.trigger,
      run_at: options.runAt.toISOString(),
      ...(options.operatorId !== undefined ? { operator_id: options.operatorId } : {}),
    };
  }

  private async trackExecution<TResult extends AdminJobResultSummary>(
    spec: RegisteredScheduledJobSpec<TResult>,
    options: JobExecutionOptions,
    runId: string,
    baseMeta: Record<string, unknown>,
  ): Promise<JobExecutionResult<TResult>> {
    const execution = this.runWithSpan(spec, options, runId, baseMeta);
    this.inFlight.add(execution);
    try {
      return await execution;
    } finally {
      this.inFlight.delete(execution);
    }
  }

  private runWithSpan<TResult extends AdminJobResultSummary>(
    spec: RegisteredScheduledJobSpec<TResult>,
    options: JobExecutionOptions,
    runId: string,
    baseMeta: Record<string, unknown>,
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
        let startedAt: number | undefined;
        let runMeta: Record<string, unknown> = baseMeta;

        try {
          return await this.locks.withLock(
            lockKey,
            async (lock): Promise<JobExecutionResult<TResult>> => {
              // 命名避开 log-sanitizer 的 token 敏感键规则，确保非敏感单调隔离序号真实落盘。
              runMeta = { ...baseMeta, lock_fence: lock.fencingToken };
              this.logger.info('开始执行定时任务', {
                event: 'job.started',
                ...runMeta,
              });

              startedAt = performance.now();
              const result = await spec.run(options.runAt);
              const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
              this.logger.info('定时任务执行完成', {
                event: 'job.completed',
                ...runMeta,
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
            },
            { ttl: spec.ttlSec * 1000 },
          );
        } catch (error: unknown) {
          if (startedAt === undefined) {
            if (error instanceof LockNotAcquiredError) {
              const reason: AdminJobSkipReason =
                error.reason === 'shutdown' ? 'shutting_down' : 'locked';
              this.logger.info(
                reason === 'shutting_down'
                  ? '服务正在停机，跳过定时任务执行'
                  : '定时任务已被其他实例持有锁，跳过本次执行',
                {
                  event:
                    reason === 'shutting_down' ? 'job.skipped_shutting_down' : 'job.skipped_locked',
                  ...baseMeta,
                },
              );
              return {
                status: 'skipped',
                reason,
                runId,
                runAt: options.runAt,
                durationMs: 0,
              };
            }

            span.recordException(error instanceof Error ? error : new Error(String(error)));
            span.setStatus({ code: SpanStatusCode.ERROR });
            this.logger.error('定时任务获取分布式锁失败，按 Fail-Closed 策略跳过执行', {
              event: 'job.lock_error',
              ...baseMeta,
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

          const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
          span.recordException(error instanceof Error ? error : new Error(String(error)));
          span.setStatus({ code: SpanStatusCode.ERROR });
          this.logger.error('定时任务执行失败', {
            event: 'job.failed',
            ...runMeta,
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
        } finally {
          span.end();
        }
      },
    );
  }
}
