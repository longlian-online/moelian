/**
 * 厂商无关的对象存储十原语端口定义（ObjectStoragePort），解耦业务逻辑与 COS/本地文件系统实现。
 * 供 apps/api 注入具体存储驱动，并由 UploadStorageOrchestrator 统一调用。
 */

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
  /** 为指定对象键签发带有效期的预签名 PUT 直传 URL。 */
  getPresignedUploadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  /** 为指定对象键签发带有效期的预签名 GET 临时读取 URL。 */
  getPresignedReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  /** 拼接对象键对应的公开只读访问 URL（无签名，用于 CDN/公开读资源）。 */
  getPublicReadUrl(key: string): string;
  /** 读取对象元信息（体积/MIME/ETag）；对象不存在或为目录时返回 `null`。 */
  headObject(key: string): Promise<StorageObjectHead | null>;
  /** 直接向存储写入文本或二进制对象内容（服务端写 index.json 等场景）。 */
  putObject(key: string, body: StoragePutBody, contentType: string): Promise<void>;
  /** 列出指定目录前缀下的全部对象键与字节大小。 */
  listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>>;
  /** 按最大字节上限读取文本对象；对象不存在返回 `null`，`maxBytes <= 0` 返回空串 `""`。 */
  readTextObject(key: string, maxBytes: number): Promise<string | null>;
  /** 在存储服务端同桶内将源对象复制到目标对象键（用于章节转正）。 */
  copyObject(sourceKey: string, destinationKey: string): Promise<void>;
  /** 删除单个对象（通常要求对不存在的键幂等）。 */
  deleteObject(key: string): Promise<void>;
  /** 批量删除对象键；空数组为空操作，单次上限由编排器按 1000 分片控制。 */
  deleteObjects(keys: Array<string>): Promise<void>;
}
