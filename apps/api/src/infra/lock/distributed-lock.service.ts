export interface LockAcquireOptions {
  readonly key: string;
  readonly ttlSec: number;
  readonly ownerId?: string;
}

export interface LockHandle {
  readonly key: string;
  readonly ownerId: string;
  readonly release: () => Promise<boolean>;
}

export type WithLockResult<T> =
  | { readonly acquired: false }
  | { readonly acquired: true; readonly value: T };

export abstract class DistributedLockService {
  abstract tryAcquire(options: LockAcquireOptions): Promise<LockHandle | null>;

  abstract release(key: string, ownerId: string): Promise<boolean>;

  async withLock<T>(
    options: LockAcquireOptions,
    fn: (handle: LockHandle) => Promise<T>,
    onReleaseError?: (error: unknown, handle: LockHandle) => void,
  ): Promise<WithLockResult<T>> {
    const handle = await this.tryAcquire(options);
    if (!handle) {
      return { acquired: false };
    }
    try {
      const value = await fn(handle);
      return { acquired: true, value };
    } finally {
      try {
        await handle.release();
      } catch (error: unknown) {
        onReleaseError?.(error, handle);
      }
    }
  }
}
