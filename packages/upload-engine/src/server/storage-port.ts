export const DEFAULT_PRESIGNED_EXPIRES_SECONDS = 300;

export interface StorageDirectoryObject {
  key: string;
  size: number;
}

export interface StorageObjectHead {
  size: number;
  contentType?: string;
  etag?: string;
}

export type StoragePutBody = string | Uint8Array;

/** 厂商无关对象存储十原语端口；所有实现须忽略前导 `/` 并抛出标准 `Error`。 */
export interface ObjectStoragePort {
  getPresignedUploadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  getPresignedReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  getPublicReadUrl(key: string): string;
  /** 对象不存在或为目录时返回 `null`。 */
  headObject(key: string): Promise<StorageObjectHead | null>;
  putObject(key: string, body: StoragePutBody, contentType: string): Promise<void>;
  listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>>;
  /** 对象不存在返回 `null`；存在且 `maxBytes <= 0` 时返回空串 `""`。 */
  readTextObject(key: string, maxBytes: number): Promise<string | null>;
  copyObject(sourceKey: string, destinationKey: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
  /** 空数组为空操作；单次批量删除上限由编排器按 1000 分片控制。 */
  deleteObjects(keys: Array<string>): Promise<void>;
}
