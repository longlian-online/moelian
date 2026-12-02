import { Injectable } from '@nestjs/common';
import COS from 'cos-nodejs-sdk-v5';

import { ContentType, ResourceType } from '@moelian/db';

import { AppConfigService } from '../config/app-config.module.ts';
import { AppError } from '../errors/app-error.ts';
import { AppLoggerService } from '../observability/logger.service.ts';

// COS SDK 的 .d.ts 将 XML 数组字段标为必选，但空目录或全成功响应在运行时可能省略对应节点。
const cosContents = (result: {
  Contents?: ReadonlyArray<COS.CosObject>;
}): ReadonlyArray<COS.CosObject> => result.Contents ?? [];

const cosErrors = (result: { Error?: ReadonlyArray<unknown> }): ReadonlyArray<unknown> =>
  result.Error ?? [];

export interface CosDirectoryObject {
  readonly key: string;
  readonly size: number;
}

export interface CosNamedUrlEntry {
  readonly key: string;
  readonly url: string;
}

export const UPLOAD_STAGING_PREFIX = 'UploadStaging/';

export const EXTRACT_RESOURCE_TYPE_BY_CONTENT_TYPE = {
  [ContentType.Manga]: ResourceType.ExtractManga,
  [ContentType.Novel]: ResourceType.ExtractNovel,
} as const satisfies Readonly<Record<ContentType, ResourceType>>;

const DIRECTORY_PREFIXES = [
  ...Object.values(EXTRACT_RESOURCE_TYPE_BY_CONTENT_TYPE).map((type) => `${type}/`),
  UPLOAD_STAGING_PREFIX,
] as const;

@Injectable()
export class CosService {
  private client: COS | undefined;

  constructor(
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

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

  getPresignedUploadUrl(key: string): string {
    const cosConfig = this.config.cos;
    return this.getClient().getObjectUrl(
      {
        Method: 'PUT',
        Expires: 300,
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
  }

  getPublicReadUrl(key: string): string {
    const normalizedKey = key.startsWith('/') ? key.slice(1) : key;
    return `${this.config.cos.url}/${normalizedKey}`;
  }

  async getDirAllObjectUrls(prefix: string): Promise<Array<string>> {
    const cosConfig = this.config.cos;
    const result = await this.getClient().getBucket({
      Prefix: prefix,
      Bucket: cosConfig.bucket,
      Region: cosConfig.region,
    });

    return cosContents(result)
      .filter((object) => object.Size !== '0')
      .map((object) => this.getPublicReadUrl(object.Key));
  }

  async getDirAllObjectUrlMap(prefix: string): Promise<Array<CosNamedUrlEntry>> {
    const cosConfig = this.config.cos;
    const client = this.getClient();
    const result = await client.getBucket({
      Prefix: prefix,
      Bucket: cosConfig.bucket,
      Region: cosConfig.region,
    });

    return cosContents(result)
      .filter((object) => object.Size !== '0')
      .map((object) => {
        const url = client.getObjectUrl(
          {
            Bucket: cosConfig.bucket,
            Region: cosConfig.region,
            Key: object.Key,
          },
          () => {},
        );
        const fileName = object.Key.split('/').at(-1);
        const baseName = fileName && fileName.length > 0 ? fileName : object.Key;
        const stem = baseName.split('.')[0];
        const name = stem && stem.length > 0 ? stem : baseName;
        return { key: name, url };
      });
  }

  async listDirectoryObjects(prefix: string): Promise<Array<CosDirectoryObject>> {
    const cosConfig = this.config.cos;
    const client = this.getClient();
    const directory = prefix.endsWith('/') ? prefix : `${prefix}/`;
    const objects: Array<CosDirectoryObject> = [];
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

  async readTextObject(key: string, maxBytes: number): Promise<string> {
    const cosConfig = this.config.cos;
    const result = await this.getClient().getObject({
      Bucket: cosConfig.bucket,
      Region: cosConfig.region,
      Key: key,
      Range: `bytes=0-${maxBytes - 1}`,
    });
    return typeof result.Body === 'string'
      ? result.Body
      : Buffer.from(result.Body).toString('utf8');
  }

  async deleteObjectByKey(key: string): Promise<void> {
    const cosConfig = this.config.cos;
    const client = this.getClient();
    if (DIRECTORY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      const objects = await this.listDirectoryObjects(key);
      for (let offset = 0; offset < objects.length; offset += 1000) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按 COS 单次 1000 对象上限分批顺序删除，失败时及时中止并避免限流
        const result = await client.deleteMultipleObject({
          Bucket: cosConfig.bucket,
          Region: cosConfig.region,
          Objects: objects.slice(offset, offset + 1000).map((item) => ({ Key: item.key })),
        });
        if (cosErrors(result).length > 0) {
          throw new Error('COS 目录清理失败');
        }
      }
      return;
    }

    const result = await client.deleteObject({
      Bucket: cosConfig.bucket,
      Region: cosConfig.region,
      Key: key,
    });
    if (result.statusCode !== 204) {
      throw new Error('COS 文件清理失败');
    }
  }

  async promoteDirectoryObjects(
    source: string,
    destination: string,
    files: ReadonlyArray<{ readonly name: string; readonly size: number }>,
    onProgress: () => Promise<void> = async () => {},
  ): Promise<Array<CosDirectoryObject>> {
    const cosConfig = this.config.cos;
    const client = this.getClient();
    const copyFile = async (file: { readonly name: string; readonly size: number }) => {
      await client.putObjectCopy({
        Bucket: cosConfig.bucket,
        Region: cosConfig.region,
        Key: `${destination}${file.name}`,
        CopySource: `${cosConfig.bucket}.cos.${cosConfig.region}.myqcloud.com/${source}${file.name}`,
      });
      await onProgress();
    };

    let index = 0;
    let failed = false;
    // 任一复制失败后其余 worker 不再领取新文件，避免继续向即将废弃的目录复制；
    // 仍等在途复制退出后才返回错误，避免清理与剩余复制互相覆盖。
    const results = await Promise.allSettled(
      Array.from({ length: Math.min(3, files.length) }, async () => {
        while (index < files.length) {
          if (failed) break;
          const file = files[index++];
          if (!file) break;
          try {
            // oxlint-disable-next-line eslint/no-await-in-loop -- 固定 3 个并发 worker 顺序领取并复制文件，控制 COS 并发度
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
