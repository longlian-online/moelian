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

// 厂商无关十原语端口；实现须忽略前导 `/` 并抛出标准 Error。
export interface ObjectStoragePort {
  getPresignedUploadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  getPresignedReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  getPublicReadUrl(key: string): string;
  // 对象不存在或为目录时返回 null。
  headObject(key: string): Promise<StorageObjectHead | null>;
  putObject(key: string, body: StoragePutBody, contentType: string): Promise<void>;
  listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>>;
  // 对象不存在返回 null；maxBytes <= 0 返回空串。
  readTextObject(key: string, maxBytes: number): Promise<string | null>;
  copyObject(sourceKey: string, destinationKey: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
  deleteObjects(keys: Array<string>): Promise<void>;
}
