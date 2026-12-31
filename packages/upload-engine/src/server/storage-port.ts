/** 预签名直传 / 读取 URL 的默认有效期（单位：秒，默认 5 分钟）。 */
export const DEFAULT_PRESIGNED_EXPIRES_SECONDS = 300;

/** 目录列举返回的对象摘要条目（`key` 不含前导 `/`）。 */
export interface StorageDirectoryObject {
  key: string;
  /** 对象实际字节数。 */
  size: number;
}

/** `headObject` 返回的单对象元信息快照。 */
export interface StorageObjectHead {
  /** 对象实际字节数。 */
  size: number;
  contentType?: string;
  etag?: string;
}

/** 服务端写入对象存储支持的原始负载类型。 */
export type StoragePutBody = string | Uint8Array;

/**
 * 厂商无关的对象存储十原语端口。
 *
 * 屏蔽腾讯云 COS、本地开发文件系统驱动（`STORAGE_DRIVER=local`）与纯内存测试替身的底层差异，
 * 供 {@link createUploadStorageOrchestrator} 在零框架、零数据库依赖下执行一致性编排。
 * 在 `apps/api` 中由抽象基类 `ObjectStorageService implements ObjectStoragePort` 承接。
 *
 * 实现契约：
 * - 所有接收 `key` / `prefix` 的方法须自动忽略前导 `/`；
 * - 探测/读取不到目标对象时须返回 `null`，而非抛异常；
 * - 底层网络、鉴权或存储故障须抛出标准 `Error` 实例。
 */
export interface ObjectStoragePort {
  /**
   * 签发供浏览器 `PUT` 直传对象存储的临时预签名 URL。
   *
   * @param expiresInSeconds 链接有效期（单位：秒），省略时使用 {@link DEFAULT_PRESIGNED_EXPIRES_SECONDS}
   */
  getPresignedUploadUrl(key: string, expiresInSeconds?: number): Promise<string>;

  /**
   * 签发私有对象的临时读取 URL（不经过 CDN 样式重写时的底层兜底读取地址）。
   *
   * @param expiresInSeconds 链接有效期（单位：秒），省略时使用 {@link DEFAULT_PRESIGNED_EXPIRES_SECONDS}
   */
  getPresignedReadUrl(key: string, expiresInSeconds?: number): Promise<string>;

  /** 拼接无签名的公开读取 URL（仅适用于允许公开访问的对象前缀）。 */
  getPublicReadUrl(key: string): string;

  /**
   * 探测单个对象的大小与基础元数据。
   *
   * @returns 对象存在时返回元信息快照；对象不存在或路径指向目录时返回 `null`
   */
  headObject(key: string): Promise<StorageObjectHead | null>;

  /** 直接向对象存储写入文本或二进制负载（服务端用于写小说 `index.json` 等小对象）。 */
  putObject(key: string, body: StoragePutBody, contentType: string): Promise<void>;

  /**
   * 列举指定前缀目录内的全部文件对象（实现须处理底层分页并返回完整列表）。
   *
   * @returns 返回对象的 `key` 不含前导 `/`；目录为空时返回空数组
   */
  listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>>;

  /**
   * 按 UTF-8 读取文本对象内容（用于服务端校验小说 `index.json`）。
   *
   * @param maxBytes 允许读取的最大字节上限；`<= 0` 时直接返回空字符串，避免无界内存读取
   * @returns 对象存在时返回文本内容；不存在时返回 `null`
   */
  readTextObject(key: string, maxBytes: number): Promise<string | null>;

  /** 在同一存储桶内执行服务端对象复制，不经过业务服务器带宽中转字节流。 */
  copyObject(sourceKey: string, destinationKey: string): Promise<void>;

  /** 删除单个对象；目标不存在时实现应视为幂等成功。 */
  deleteObject(key: string): Promise<void>;

  /**
   * 批量删除一组对象键。
   *
   * 单批条数由编排器按 `deleteBatchLimit`（默认 `1000`）切分，实现直接向存储后端发起单次批量删除即可。
   */
  deleteObjects(keys: Array<string>): Promise<void>;
}
