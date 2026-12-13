import { Injectable } from '@nestjs/common';

import type { AdminJobItem, AdminJobResultSummary } from '@moelian/contracts/admin';

export const DEFAULT_JOB_LOCK_TTL_SEC = 30;

type ScheduledTaskHandler<TResult extends AdminJobResultSummary = AdminJobResultSummary> = (
  runAt: Date,
) => Promise<TResult>;

export interface ScheduledJobSpecInput<
  TResult extends AdminJobResultSummary = AdminJobResultSummary,
> {
  name: string;
  ttlSec?: number;
  allowManualTrigger?: boolean;
  run: ScheduledTaskHandler<TResult>;
}

export interface RegisteredScheduledJobSpec<
  TResult extends AdminJobResultSummary = AdminJobResultSummary,
> extends AdminJobItem {
  run: ScheduledTaskHandler<TResult>;
}

@Injectable()
export class JobRegistryService {
  private readonly jobs = new Map<string, RegisteredScheduledJobSpec>();

  register<TResult extends AdminJobResultSummary>(
    spec: ScheduledJobSpecInput<TResult>,
  ): RegisteredScheduledJobSpec<TResult> {
    if (this.jobs.has(spec.name)) {
      throw new Error(`重复注册定时任务: ${spec.name}`);
    }
    const ttlSec = spec.ttlSec ?? DEFAULT_JOB_LOCK_TTL_SEC;
    if (!Number.isSafeInteger(ttlSec) || ttlSec < 1) {
      throw new RangeError(`定时任务 ${spec.name} 的锁 TTL 必须为正整数秒，实际收到: ${ttlSec}`);
    }
    const registered: RegisteredScheduledJobSpec<TResult> = {
      name: spec.name,
      ttlSec,
      allowManualTrigger: spec.allowManualTrigger ?? false,
      run: spec.run,
    };
    this.jobs.set(spec.name, registered);
    return registered;
  }

  get(name: string): RegisteredScheduledJobSpec | undefined {
    return this.jobs.get(name);
  }

  list(): Array<AdminJobItem> {
    return Array.from(this.jobs.values(), ({ name, ttlSec, allowManualTrigger }) => ({
      name,
      ttlSec,
      allowManualTrigger,
    })).toSorted((left, right) => left.name.localeCompare(right.name));
  }
}
