import { isUploadAbortError, putBlobWithProgress } from '~/utils/upload/transfer';

const COS_UPLOAD_TIMEOUT_MS = 120_000;

interface CosUploadUrlRes {
  id: number;
  url: string;
  fileUrl: string;
}

export interface UploadProgress {
  percent: number; // 0-100
  speed: string;
  loaded: number;
  total: number;
}

const createCancelError = (cause?: unknown) =>
  new Error('用户取消了上传', cause !== undefined ? { cause } : undefined);

const formatSpeed = (bytesPerSecond: number): string => {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s';
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  let index = 0;
  let speed = bytesPerSecond;
  while (speed >= 1024 && index < units.length - 1) {
    speed /= 1024;
    index++;
  }
  return `${speed.toFixed(2)} ${units[index]}`;
};

export const uploadToCos = async (
  file: File,
  getUploadUrlApi: string,
  type: 'Manga' | 'Novel' | 'Avatar' | 'Cover',
  onProgress?: (progress: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<number> => {
  if (!(file instanceof File)) {
    throw new Error('文件参数无效');
  }

  if (!file.name) {
    throw new Error('文件名称无效');
  }

  if (signal?.aborted) {
    throw createCancelError(signal.reason);
  }

  const ext = file.name.split('.').pop() ?? '';

  const { data, error } = await useApiFetch<CosUploadUrlRes>(getUploadUrlApi, {
    method: 'POST',
    body: {
      ext,
      size: file.size,
      type,
    },
    signal,
  });

  if (signal?.aborted) {
    throw createCancelError(signal.reason ?? error.value);
  }

  if (error.value) {
    throw new Error('获取上传URL失败');
  }

  if (!data.value?.data) {
    throw new Error('API返回数据格式错误');
  }

  const fileId = data.value.data.id;
  const uploadInfo = data.value.data;

  if (!fileId || typeof fileId !== 'number') {
    throw new Error('获取到的资源ID无效');
  }

  if (!uploadInfo.url) {
    throw new Error('获取到的上传URL无效');
  }

  let lastLoaded = 0;
  let lastTime = Date.now();

  try {
    await putBlobWithProgress(uploadInfo.url, file, {
      signal,
      timeout: COS_UPLOAD_TIMEOUT_MS,
      onProgress: ({ loaded, total }) => {
        const now = Date.now();
        const deltaTime = (now - lastTime) / 1000;
        let speedBps = 0;

        // 仅在时间推进后更新采样锚点，避免同一毫秒内触发事件丢弃字节或除零产生 Infinity。
        if (deltaTime > 0) {
          speedBps = (loaded - lastLoaded) / deltaTime;
          lastLoaded = loaded;
          lastTime = now;
        }

        onProgress?.({
          percent: Math.min(100, Math.round((loaded / total) * 100)),
          speed: formatSpeed(speedBps),
          loaded,
          total,
        });
      },
    });

    return fileId;
  } catch (uploadError) {
    if (isUploadAbortError(uploadError, signal)) {
      throw createCancelError(uploadError);
    }

    throw uploadError;
  }
};
