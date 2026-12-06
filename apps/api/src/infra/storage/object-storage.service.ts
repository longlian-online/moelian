import { AppError } from '#infra/errors/app-error.ts';

export const DEFAULT_PRESIGNED_EXPIRES_SECONDS = 300;

const DELETE_BATCH_LIMIT = 1000;
const PROMOTE_CONCURRENCY = 3;

export interface StorageDirectoryObject {
  readonly key: string;
  readonly size: number;
}

export interface StorageNamedUrlEntry {
  readonly key: string;
  readonly url: string;
}

const extractFileStem = (key: string): string => {
  const fileName = key.split('/').at(-1);
  const baseName = fileName && fileName.length > 0 ? fileName : key;
  const stem = baseName.split('.')[0];
  return stem && stem.length > 0 ? stem : baseName;
};

export abstract class ObjectStorageService {
  abstract getPresignedUploadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  abstract getPublicReadUrl(key: string): string;
  abstract listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>>;
  abstract readTextObject(key: string, maxBytes: number): Promise<string | null>;
  abstract copyObject(sourceKey: string, destinationKey: string): Promise<void>;
  abstract deleteObject(key: string): Promise<void>;
  abstract deleteObjects(keys: ReadonlyArray<string>): Promise<void>;

  async getDirAllObjectUrls(prefix: string): Promise<Array<string>> {
    const objects = await this.listDirectoryObjects(prefix);
    return objects
      .filter((object) => object.size > 0)
      .map((object) => this.getPublicReadUrl(object.key));
  }

  async getDirAllObjectUrlMap(prefix: string): Promise<Array<StorageNamedUrlEntry>> {
    const objects = await this.listDirectoryObjects(prefix);
    return objects
      .filter((object) => object.size > 0)
      .map((object) => ({
        key: extractFileStem(object.key),
        url: this.getPublicReadUrl(object.key),
      }));
  }

  async deleteDirectory(prefix: string): Promise<void> {
    const objects = await this.listDirectoryObjects(prefix);
    for (let offset = 0; offset < objects.length; offset += DELETE_BATCH_LIMIT) {
      const batch = objects.slice(offset, offset + DELETE_BATCH_LIMIT).map((item) => item.key);
      // oxlint-disable-next-line eslint/no-await-in-loop -- 按对象存储单次 1000 对象上限分批顺序删除，失败时及时中止
      await this.deleteObjects(batch);
    }
  }

  async promoteDirectoryObjects(
    source: string,
    destination: string,
    files: ReadonlyArray<{ readonly name: string; readonly size: number }>,
    onProgress: () => Promise<void> = async () => {},
  ): Promise<Array<StorageDirectoryObject>> {
    const copyFile = async (file: { readonly name: string; readonly size: number }) => {
      await this.copyObject(`${source}${file.name}`, `${destination}${file.name}`);
      await onProgress();
    };

    let index = 0;
    let failed = false;
    // 任一复制失败后其余 worker 不再领取新文件，等在途复制退出后再抛错，避免清理与复制互相覆盖。
    const results = await Promise.allSettled(
      Array.from({ length: Math.min(PROMOTE_CONCURRENCY, files.length) }, async () => {
        while (index < files.length) {
          if (failed) break;
          const file = files[index++];
          if (!file) break;
          try {
            // oxlint-disable-next-line eslint/no-await-in-loop -- 固定 3 个并发 worker 顺序领取并复制文件，控制对象存储并发度
            await copyFile(file);
          } catch (error: unknown) {
            failed = true;
            throw error;
          }
        }
      }),
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    if (rejected.length > 0) {
      const appError: unknown = rejected.find((item) => item.reason instanceof AppError)?.reason;
      if (appError instanceof AppError) {
        throw appError;
      }
      throw new Error('正式资源复制失败，请重试确认');
    }
    return this.listDirectoryObjects(destination);
  }
}
