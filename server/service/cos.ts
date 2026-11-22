import type COS from 'cos-nodejs-sdk-v5';

import { useCOS } from '~/server/lib/cos';
import logger from '~/server/lib/winston';

// COS SDK 的 .d.ts 将 XML 数组字段标为必选，但空目录或全成功响应在运行时可能省略对应节点。
function cosContents(result: {
  Contents?: ReadonlyArray<COS.CosObject>;
}): ReadonlyArray<COS.CosObject> {
  return result.Contents ?? [];
}

function cosErrors(result: { Error?: ReadonlyArray<unknown> }): ReadonlyArray<unknown> {
  return result.Error ?? [];
}

export interface GetPresignedUploadUrlInput {
  key: string;
}
export const getPresignedUploadUrl = (params: GetPresignedUploadUrlInput) => {
  const cosConfig = useRuntimeConfig().storage.cos;
  return useCOS().getObjectUrl(
    {
      Method: 'PUT',
      Expires: 300,
      Bucket: cosConfig.bucket,
      Region: cosConfig.region,
      Key: params.key,
    },
    (err: COS.CosError, _: COS.GetObjectUrlResult) => {
      if (err) {
        logger.error('获取预签名上传链接失败', err);
      }
    },
  );
};

export interface GetPresignedReadUrlInput {
  key: string;
}
// 移除使用预签名读的方式，暂时只修改实现
// TODO 优化语义
export const getPresignedReadUrl = (params: GetPresignedReadUrlInput) => {
  const cosConfig = useRuntimeConfig().storage.cos;
  if (params.key.startsWith('/')) {
    params.key = params.key.substring(1);
  }
  return `${cosConfig.url}/${params.key}`;
};

export const getDirAllObjectURLs = async (prefix: string) => {
  const cosConfig = useRuntimeConfig().storage.cos;
  const result = await useCOS().getBucket({
    Prefix: prefix,
    Bucket: cosConfig.bucket,
    Region: cosConfig.region,
  });

  const urls = cosContents(result)
    .filter((object) => {
      return object.Size !== '0';
    })
    .map((object) => {
      return getPresignedReadUrl({ key: object.Key });
    });

  return urls;
};

export const getDirAllObjectURLMap = async (prefix: string) => {
  const cosConfig = useRuntimeConfig().storage.cos;
  const result = await useCOS().getBucket({
    Prefix: prefix,
    Bucket: cosConfig.bucket,
    Region: cosConfig.region,
  });

  return cosContents(result)
    .filter((object) => {
      return object.Size !== '0';
    })
    .map((object) => {
      const url = useCOS().getObjectUrl(
        {
          Bucket: cosConfig.bucket,
          Region: cosConfig.region,
          Key: object.Key,
        },
        () => {},
      );
      // 取出文件名
      const fileName = object.Key.split('/').at(-1);
      const baseName = fileName && fileName.length > 0 ? fileName : object.Key;
      // 移除后缀
      const stem = baseName.split('.')[0];
      const name = stem && stem.length > 0 ? stem : baseName;
      return {
        key: name,
        url,
      };
    });
};

/** 新上传的清单校验与清理必须遍历所有分页，目录边界固定为 /。 */
export const listDirectoryObjects = async (
  prefix: string,
): Promise<Array<{ key: string; size: number }>> => {
  const config = useRuntimeConfig().storage.cos;
  const directory = prefix.endsWith('/') ? prefix : prefix + '/';
  const objects: Array<{ key: string; size: number }> = [];
  let marker = '';
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- COS 分页列举依赖上一页返回的 NextMarker 游标，必须顺序请求
    const result = await useCOS().getBucket({
      Bucket: config.bucket,
      Region: config.region,
      Prefix: directory,
      Marker: marker,
      MaxKeys: 1000,
    });
    for (const object of cosContents(result)) {
      if (object.Key !== directory) objects.push({ key: object.Key, size: Number(object.Size) });
    }
    const isTruncated: unknown = result.IsTruncated;
    if (isTruncated !== true && isTruncated !== 'true') break;
    const next = result.NextMarker;
    if (!next || next === marker) throw new Error('COS 分页游标无效');
    marker = next;
  }
  return objects;
};

export const readTextObject = async (key: string) => {
  const config = useRuntimeConfig().storage.cos;
  const result = await useCOS().getObject({
    Bucket: config.bucket,
    Region: config.region,
    Key: key,
    Range: 'bytes=0-10485759',
  });
  return typeof result.Body === 'string' ? result.Body : Buffer.from(result.Body).toString('utf8');
};

export const deleteObjectByKey = async (key: string) => {
  const config = useRuntimeConfig().storage.cos;
  if (
    key.startsWith('ExtractManga/') ||
    key.startsWith('ExtractNovel/') ||
    key.startsWith('UploadStaging/')
  ) {
    const objects = await listDirectoryObjects(key);
    for (let offset = 0; offset < objects.length; offset += 1000) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 按 COS 单次 1000 对象上限分批顺序删除，失败时及时中止并避免限流
      const result = await useCOS().deleteMultipleObject({
        Bucket: config.bucket,
        Region: config.region,
        Objects: objects.slice(offset, offset + 1000).map((o) => ({ Key: o.key })),
      });
      if (cosErrors(result).length > 0) throw new Error('COS 目录清理失败');
    }
  } else {
    const result = await useCOS().deleteObject({
      Bucket: config.bucket,
      Region: config.region,
      Key: key,
    });
    if (result.statusCode !== 204) throw new Error('COS 文件清理失败');
  }
};

/** COS 内部复制，不下载图片到应用服务器；每次确认使用独立正式目录。 */
export const promoteDirectoryObjects = async (
  source: string,
  destination: string,
  files: Array<{ name: string; size: number }>,
  onProgress: () => Promise<void> = async () => {},
) => {
  const config = useRuntimeConfig().storage.cos;
  const copyFile = async (file: { name: string; size: number }) => {
    await useCOS().putObjectCopy({
      Bucket: config.bucket,
      Region: config.region,
      Key: destination + file.name,
      CopySource: `${config.bucket}.cos.${config.region}.myqcloud.com/${source + file.name}`,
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
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    }),
  );
  if (results.some((result) => result.status === 'rejected'))
    throw new Error('正式资源复制失败，请重试确认');
  return listDirectoryObjects(destination);
};
