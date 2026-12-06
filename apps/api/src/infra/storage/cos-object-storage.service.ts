import { Injectable } from '@nestjs/common';
import COS from 'cos-nodejs-sdk-v5';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import {
  DEFAULT_PRESIGNED_EXPIRES_SECONDS,
  ObjectStorageService,
} from './object-storage.service.ts';
import type { StorageDirectoryObject } from './object-storage.service.ts';

// COS SDK 的 .d.ts 将 XML 数组字段标为必选，但空目录或全成功响应在运行时可能省略对应节点。
const cosContents = (result: {
  Contents?: ReadonlyArray<COS.CosObject>;
}): ReadonlyArray<COS.CosObject> => result.Contents ?? [];

const cosErrors = (result: { Error?: ReadonlyArray<unknown> }): ReadonlyArray<unknown> =>
  result.Error ?? [];

const isCosNotFoundError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  if ('statusCode' in error && error.statusCode === 404) return true;
  return 'code' in error && error.code === 'NoSuchKey';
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

  getPresignedUploadUrl(
    key: string,
    expiresInSeconds: number = DEFAULT_PRESIGNED_EXPIRES_SECONDS,
  ): Promise<string> {
    const cosConfig = this.config.cos;
    const url = this.getClient().getObjectUrl(
      {
        Method: 'PUT',
        Expires: expiresInSeconds,
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: key,
      },
      (err: COS.CosError) => {
        if (err) {
          this.logger.error('获取预签名上传链接失败', { error: err });
        }
      },
    );
    return Promise.resolve(url);
  }

  getPublicReadUrl(key: string): string {
    const normalizedKey = key.startsWith('/') ? key.slice(1) : key;
    return `${this.config.cos.url}/${normalizedKey}`;
  }

  async listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>> {
    const cosConfig = this.config.cos;
    const client = this.getClient();
    const directory = prefix.endsWith('/') ? prefix : `${prefix}/`;
    const objects: Array<StorageDirectoryObject> = [];
    let marker = '';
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
  }

  async readTextObject(key: string, maxBytes: number): Promise<string | null> {
    const cosConfig = this.config.cos;
    try {
      const result = await this.getClient().getObject({
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: key,
        Range: `bytes=0-${maxBytes - 1}`,
      });
      return typeof result.Body === 'string'
        ? result.Body
        : Buffer.from(result.Body).toString('utf8');
    } catch (error: unknown) {
      if (isCosNotFoundError(error)) {
        return null;
      }
      throw error;
    }
  }

  async copyObject(sourceKey: string, destinationKey: string): Promise<void> {
    const cosConfig = this.config.cos;
    await this.getClient().putObjectCopy({
      Bucket: cosConfig.bucket,
      Region: cosConfig.region,
      Key: destinationKey,
      CopySource: `${cosConfig.bucket}.cos.${cosConfig.region}.myqcloud.com/${sourceKey}`,
    });
  }

  async deleteObject(key: string): Promise<void> {
    const cosConfig = this.config.cos;
    const result = await this.getClient().deleteObject({
      Bucket: cosConfig.bucket,
      Region: cosConfig.region,
      Key: key,
    });
    if (result.statusCode !== 204) {
      throw new Error('COS 文件清理失败');
    }
  }

  async deleteObjects(keys: ReadonlyArray<string>): Promise<void> {
    if (keys.length === 0) {
      return;
    }
    const cosConfig = this.config.cos;
    const result = await this.getClient().deleteMultipleObject({
      Bucket: cosConfig.bucket,
      Region: cosConfig.region,
      Objects: keys.map((key) => ({ Key: key })),
    });
    if (cosErrors(result).length > 0) {
      throw new Error('COS 目录清理失败');
    }
  }
}
