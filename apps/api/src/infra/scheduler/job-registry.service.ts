import { Injectable } from '@nestjs/common';

export const DEFAULT_JOB_LOCK_TTL_SEC = 300;

type ScheduledTaskHandler<TResult = unknown> = (runAt: Date) => Promise<TResult>;

export interface ScheduledJobSpec<TResult = unknown> {
  readonly name: string;
  readonly ttlSec?: number;
  readonly allowManualTrigger?: boolean;
  readonly run: ScheduledTaskHandler<TResult>;
}

export interface ScheduledJobMetadata {
  readonly name: string;
  readonly ttlSec: number;
  readonly allowManualTrigger: boolean;
}

@Injectable()
export class JobRegistryService {
  private readonly jobs = new Map<string, ScheduledJobSpec>();

  register<TResult>(spec: ScheduledJobSpec<TResult>): void {
    if (this.jobs.has(spec.name)) {
      throw new Error(`重复注册定时任务: ${spec.name}`);
    }
    this.jobs.set(spec.name, spec);
  }

  get(name: string): ScheduledJobSpec | undefined {
    return this.jobs.get(name);
  }

  list(): Array<ScheduledJobMetadata> {
    return Array.from(this.jobs.values(), (spec) => ({
      name: spec.name,
      ttlSec: spec.ttlSec ?? DEFAULT_JOB_LOCK_TTL_SEC,
      allowManualTrigger: spec.allowManualTrigger ?? false,
    })).toSorted((left, right) => left.name.localeCompare(right.name));
  }
}
