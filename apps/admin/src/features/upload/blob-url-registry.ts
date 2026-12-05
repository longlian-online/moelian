export interface BlobUrlRegistry {
  readonly acquire: (taskId: string, blob: Blob) => string;
  readonly revokeBlob: (taskId: string, blob: Blob | null | undefined) => void;
  readonly revokeBlobs: (taskId: string, blobs: Iterable<Blob | null | undefined>) => void;
  readonly revokeTask: (taskId: string) => void;
  readonly revokeAll: () => void;
  readonly count: (taskId?: string) => number;
}

export const createBlobUrlRegistry = (): BlobUrlRegistry => {
  const buckets = new Map<string, Map<Blob, string>>();

  const acquire = (taskId: string, blob: Blob): string => {
    let bucket = buckets.get(taskId);
    if (bucket === undefined) {
      bucket = new Map<Blob, string>();
      buckets.set(taskId, bucket);
    }
    const existing = bucket.get(blob);
    if (existing !== undefined) {
      return existing;
    }
    const url = URL.createObjectURL(blob);
    bucket.set(blob, url);
    return url;
  };

  const revokeBlob = (taskId: string, blob: Blob | null | undefined): void => {
    if (blob === null || blob === undefined) {
      return;
    }
    const bucket = buckets.get(taskId);
    if (bucket === undefined) {
      return;
    }
    const url = bucket.get(blob);
    if (url === undefined) {
      return;
    }
    bucket.delete(blob);
    if (bucket.size === 0) {
      buckets.delete(taskId);
    }
    URL.revokeObjectURL(url);
  };

  const revokeBlobs = (taskId: string, blobs: Iterable<Blob | null | undefined>): void => {
    for (const blob of blobs) {
      revokeBlob(taskId, blob);
    }
  };

  const revokeTask = (taskId: string): void => {
    const bucket = buckets.get(taskId);
    if (bucket === undefined) {
      return;
    }
    buckets.delete(taskId);
    for (const url of bucket.values()) {
      URL.revokeObjectURL(url);
    }
  };

  const revokeAll = (): void => {
    for (const bucket of buckets.values()) {
      for (const url of bucket.values()) {
        URL.revokeObjectURL(url);
      }
    }
    buckets.clear();
  };

  const count = (taskId?: string): number => {
    if (taskId !== undefined) {
      return buckets.get(taskId)?.size ?? 0;
    }
    let total = 0;
    for (const bucket of buckets.values()) {
      total += bucket.size;
    }
    return total;
  };

  return {
    acquire,
    revokeBlob,
    revokeBlobs,
    revokeTask,
    revokeAll,
    count,
  };
};

export const blobUrlRegistry = createBlobUrlRegistry();
