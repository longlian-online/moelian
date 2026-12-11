import { Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DistributedLockService } from './distributed-lock.service.ts';
import type { LockAcquireOptions, LockHandle } from './distributed-lock.service.ts';

interface InMemoryLockEntry {
  readonly ownerId: string;
  readonly expiresAt: number;
}

@Injectable()
export class InMemoryLockService extends DistributedLockService {
  private readonly locks = new Map<string, InMemoryLockEntry>();

  tryAcquire(options: LockAcquireOptions): Promise<LockHandle | null> {
    const now = Date.now();
    const existing = this.locks.get(options.key);
    if (existing && existing.expiresAt > now) {
      return Promise.resolve(null);
    }
    const ownerId = options.ownerId ?? uuidv7();
    this.locks.set(options.key, {
      ownerId,
      expiresAt: now + options.ttlSec * 1000,
    });
    return Promise.resolve({
      key: options.key,
      ownerId,
      release: () => this.release(options.key, ownerId),
    });
  }

  release(key: string, ownerId: string): Promise<boolean> {
    const existing = this.locks.get(key);
    if (!existing || existing.ownerId !== ownerId) {
      return Promise.resolve(false);
    }
    this.locks.delete(key);
    return Promise.resolve(true);
  }
}
