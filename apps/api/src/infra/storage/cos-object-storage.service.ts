import { Injectable } from '@nestjs/common';
import COS from 'cos-nodejs-sdk-v5';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { DEFAULT_PRESIGNED_EXPIRES_SECONDS } from '@moelian/upload-engine/server';
import type {
  StorageDirectoryObject,
  StorageObjectHead,
  StoragePutBody,
} from '@moelian/upload-engine/server';

import { ObjectStorageService } from './object-storage.service.ts';

// COS SDK 的 .d.ts 将 XML 数组字段标为必选，但空目录或全成功响应在运行时可能省略对应节点。
const cosContents = (result: { Contents?: Array<COS.CosObject> }): Array<COS.CosObject> =>
  result.Contents ?? [];

const cosErrors = (result: { Error?: Array<unknown> }): Array<unknown> => result.Error ?? [];

const isCosNotFoundError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  if ('statusCode' in error && error.statusCode === 404) return true;
  return 'code' in error && error.code === 'NoSuchKey';
};

// cos-nodejs-sdk-v5 对网络断连与非 XML 网关错会拒绝纯字面量对象，归一化为标准 Error 保全 cause 与重试语义。
const toCosError = (error: unknown, fallbackMessage: string): Error => {
  if (error instanceof Error) {
    return error;
  }
  if (typeof error === 'object' && error !== null) {
    const parts: Array<string> = [];
    if ('code' in error && (typeof error.code === 'string' || typeof error.code === 'number')) {
      parts.push(`code=${String(error.code)}`);
    }
    if ('statusCode' in error && typeof error.statusCode === 'number') {
      parts.push(`status=${error.statusCode}`);
    }
    if ('message' in error && typeof error.message === 'string' && error.message.length > 0) {
      parts.push(error.message);
    }
    const detail = parts.length > 0 ? `${fallbackMessage}: ${parts.join(' ')}` : fallbackMessage;
    return new Error(detail, { cause: error });
  }
  return new Error(fallbackMessage, { cause: error });
};

const stripLeadingSlash = (key: string): string => (key.startsWith('/') ? key.slice(1) : key);

const readHeader = (
  headers: Record<string, unknown> | undefined,
  targetName: string,
): string | undefined => {
  if (!headers) {
    return undefined;
  }
  const lowerTarget = targetName.toLowerCase();
  for (const [name, rawValue] of Object.entries(headers)) {
    if (name.toLowerCase() !== lowerTarget) {
      continue;
    }
    if (typeof rawValue === 'string') {
      return rawValue;
    }
    if (typeof rawValue === 'number') {
      return String(rawValue);
    }
    if (Array.isArray(rawValue) && typeof rawValue[0] === 'string') {
      return rawValue[0];
    }
  }
  return undefined;
};

const toCosBuffer = (body: StoragePutBody): Buffer => {
  if (typeof body === 'string') {
    return Buffer.from(body, 'utf8');
  }
  return Buffer.isBuffer(body) ? body : Buffer.from(body.buffer, body.byteOffset, body.byteLength);
};

@Injectable()
export class CosObjectStorageService extends ObjectStorageService {
  private client: COS | undefined;

  constructor(
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {
    super();
  }

  private getClient(): COS {
    if (!this.client) {
      this.client = new COS({
        SecretId: this.config.cos.secretId,
        SecretKey: this.config.cos.secretKey,
      });
      this.logger.info('COS 客户端已初始化');
    }
    return this.client;
  }

  private buildPresignedUrl(
    method: 'PUT' | 'GET',
    key: string,
    expiresInSeconds: number,
    errorMessage: string,
  ): Promise<string> {
    const cosConfig = this.config.cos;
    const url = this.getClient().getObjectUrl(
      {
        Method: method,
        Sign: true,
        Expires: expiresInSeconds,
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: stripLeadingSlash(key),
      },
      (err: COS.CosError) => {
        if (err) {
          this.logger.error(errorMessage, { error: err });
        }
      },
    );
    return Promise.resolve(url);
  }

  getPresignedUploadUrl(
    key: string,
    expiresInSeconds: number = DEFAULT_PRESIGNED_EXPIRES_SECONDS,
  ): Promise<string> {
    return this.buildPresignedUrl('PUT', key, expiresInSeconds, '获取预签名上传链接失败');
  }

  getPresignedReadUrl(
    key: string,
    expiresInSeconds: number = DEFAULT_PRESIGNED_EXPIRES_SECONDS,
  ): Promise<string> {
    return this.buildPresignedUrl('GET', key, expiresInSeconds, '获取预签名读取链接失败');
  }

  getPublicReadUrl(key: string): string {
    return `${this.config.cos.url}/${stripLeadingSlash(key)}`;
  }

  async headObject(key: string): Promise<StorageObjectHead | null> {
    const cosConfig = this.config.cos;
    try {
      const result = await this.getClient().headObject({
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: stripLeadingSlash(key),
      });
      const rawLength = readHeader(result.headers, 'content-length');
      const size =
        rawLength !== undefined && rawLength.trim().length > 0 ? Number(rawLength) : Number.NaN;
      if (!Number.isSafeInteger(size) || size < 0) {
        throw new Error('COS 对象元信息缺少合法 Content-Length');
      }
      const contentType = readHeader(result.headers, 'content-type');
      const etag =
        typeof result.ETag === 'string' && result.ETag.length > 0
          ? result.ETag
          : readHeader(result.headers, 'etag');
      return {
        size,
        ...(contentType !== undefined ? { contentType } : {}),
        ...(etag !== undefined ? { etag } : {}),
      };
    } catch (error: unknown) {
      if (isCosNotFoundError(error)) {
        return null;
      }
      throw toCosError(error, 'COS 读取对象元信息失败');
    }
  }

  async putObject(key: string, body: StoragePutBody, contentType: string): Promise<void> {
    const cosConfig = this.config.cos;
    // COS SDK 的 UploadBody 不接受裸 Uint8Array，统一归一化为 Buffer 并显式传字节长度。
    const payload = toCosBuffer(body);
    try {
      await this.getClient().putObject({
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: stripLeadingSlash(key),
        Body: payload,
        ContentLength: payload.byteLength,
        ContentType: contentType,
      });
    } catch (error: unknown) {
      throw toCosError(error, 'COS 写入对象失败');
    }
  }

  async listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>> {
    const cosConfig = this.config.cos;
    const client = this.getClient();
    const normalized = stripLeadingSlash(prefix);
    const directory = normalized.endsWith('/') ? normalized : `${normalized}/`;
    const objects: Array<StorageDirectoryObject> = [];
    let marker = '';
    try {
      for (;;) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- COS 分页列举依赖上一页返回的 NextMarker 游标，必须顺序请求
        const result = await client.getBucket({
          Bucket: cosConfig.bucket,
          Region: cosConfig.region,
          Prefix: directory,
          Marker: marker,
          MaxKeys: 1000,
        });
        for (const object of cosContents(result)) {
          if (object.Key !== directory) {
            objects.push({ key: object.Key, size: Number(object.Size) });
          }
        }
        const isTruncated: unknown = result.IsTruncated;
        if (isTruncated !== true && isTruncated !== 'true') break;
        const next = result.NextMarker;
        if (!next || next === marker) {
          throw new Error('COS 分页游标无效');
        }
        marker = next;
      }
      return objects;
    } catch (error: unknown) {
      throw toCosError(error, 'COS 列举目录对象失败');
    }
  }

  async readTextObject(key: string, maxBytes: number): Promise<string | null> {
    return (await this.readBytesObject(key, maxBytes))?.toString('utf8') ?? null;
  }
  async readBytesObject(key: string, maxBytes: number): Promise<Buffer | null> {
    const normalizedKey = stripLeadingSlash(key);
    if (maxBytes <= 0) {
      const head = await this.headObject(normalizedKey);
      return head === null ? null : Buffer.alloc(0);
    }
    const cosConfig = this.config.cos;
    try {
      const result = await this.getClient().getObject({
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: normalizedKey,
        Range: `bytes=0-${maxBytes - 1}`,
      });
      return Buffer.from(result.Body);
    } catch (error: unknown) {
      if (isCosNotFoundError(error)) {
        return null;
      }
      throw toCosError(error, 'COS 读取文本对象失败');
    }
  }

  async copyObject(sourceKey: string, destinationKey: string): Promise<void> {
    const cosConfig = this.config.cos;
    const normalizedSource = stripLeadingSlash(sourceKey);
    const normalizedDestination = stripLeadingSlash(destinationKey);
    try {
      await this.getClient().putObjectCopy({
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: normalizedDestination,
        CopySource: `${cosConfig.bucket}.cos.${cosConfig.region}.myqcloud.com/${normalizedSource}`,
      });
    } catch (error: unknown) {
      throw toCosError(error, 'COS 复制对象失败');
    }
  }

  async deleteObject(key: string): Promise<void> {
    const cosConfig = this.config.cos;
    let result;
    try {
      result = await this.getClient().deleteObject({
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: stripLeadingSlash(key),
      });
    } catch (error: unknown) {
      throw toCosError(error, 'COS 文件清理失败');
    }
    if (result.statusCode !== 204) {
      throw new Error('COS 文件清理失败');
    }
  }

  async deleteObjects(keys: Array<string>): Promise<void> {
    if (keys.length === 0) {
      return;
    }
    const cosConfig = this.config.cos;
    let result;
    try {
      result = await this.getClient().deleteMultipleObject({
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Objects: keys.map((key) => ({ Key: stripLeadingSlash(key) })),
      });
    } catch (error: unknown) {
      throw toCosError(error, 'COS 目录清理失败');
    }
    if (cosErrors(result).length > 0) {
      throw new Error('COS 目录清理失败');
    }
  }
}
