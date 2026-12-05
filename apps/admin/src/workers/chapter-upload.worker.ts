import mammoth from 'mammoth';

import {
  digestBlob,
  DOCX_EXT_REGEX,
  isMangaImage,
  MAX_CHAPTERS_PER_BATCH,
  MAX_FILE_BYTES,
  MAX_MANGA_PREPROCESS_BYTES,
  MAX_MANGA_PREPROCESS_FILES,
  naturalFileOrder,
} from '@/features/upload/kernel/import';
import type {
  ImportSource,
  WorkerNovelImage,
  WorkerRequest,
  WorkerResponse,
} from '@/features/upload/types';
import { FILE_EXT_PATTERN } from '@moelian/contracts/admin';

const MAX_IMAGE_EDGE = 16_383;
const MAX_IMAGE_PIXELS = 60_000_000;
const WEBP_QUALITY = 0.9;

const IMAGE_CONTENT_TYPE_EXT: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
};

const send = (message: WorkerResponse): void => {
  self.postMessage(message);
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : '文件处理失败';

const processMangaImage = async (
  image: ImportSource,
  index: number,
  total: number,
  originals: ReadonlySet<string>,
  state: { totalBytes: number },
): Promise<void> => {
  let bitmap: ImageBitmap | undefined;
  let source: Blob | undefined;
  let sourceHash = '';
  send({
    type: 'progress',
    message: `正在转换 ${image.name}`,
    done: index,
    total,
  });
  try {
    source = image.file;
    state.totalBytes += source.size;
    if (state.totalBytes > MAX_MANGA_PREPROCESS_BYTES) {
      throw new Error('图片总大小超过1GB，请拆分章节');
    }
    sourceHash = await digestBlob(source);
    if (originals.has(image.name)) {
      if (source.size > MAX_FILE_BYTES) {
        throw new Error('原图不能超过50MB，请选择更小的文件');
      }
      send({
        type: 'manga-item',
        file: {
          sourceName: image.name,
          blob: source,
          size: source.size,
          hash: sourceHash,
          sourceHash,
          original: true,
        },
      });
      return;
    }
    if (
      typeof Reflect.get(self, 'OffscreenCanvas') !== 'function' ||
      typeof Reflect.get(self, 'createImageBitmap') !== 'function'
    ) {
      throw new Error('当前浏览器不支持后台图片转换，请使用新版 Chrome / Edge');
    }
    bitmap = await createImageBitmap(source);
    if (
      bitmap.width > MAX_IMAGE_EDGE ||
      bitmap.height > MAX_IMAGE_EDGE ||
      bitmap.width * bitmap.height > MAX_IMAGE_PIXELS
    ) {
      throw new Error('图片尺寸过大，请先分割图片（最长边16383像素，最多6000万像素）');
    }
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('无法创建图片画布');
    }
    context.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({
      type: 'image/webp',
      quality: WEBP_QUALITY,
    });
    if (blob.type !== 'image/webp') {
      throw new Error('浏览器无法生成 WebP，请更换浏览器');
    }
    const useOriginal = blob.size >= source.size;
    const output = useOriginal ? source : blob;
    if (output.size > MAX_FILE_BYTES) {
      throw new Error('上传图片不能超过50MB，请选择更小的文件');
    }
    send({
      type: 'manga-item',
      file: {
        sourceName: image.name,
        blob: output,
        size: output.size,
        hash: useOriginal ? sourceHash : await digestBlob(output),
        original: useOriginal,
        originalSize: source.size,
        sourceHash,
      },
    });
  } catch (error) {
    send({
      type: 'manga-item',
      file: {
        sourceName: image.name,
        blob: source ?? new Blob(),
        size: source?.size ?? 0,
        hash: '',
        sourceHash,
        error: messageOf(error),
        original: originals.has(image.name),
      },
    });
    if (state.totalBytes > MAX_MANGA_PREPROCESS_BYTES) {
      throw new Error('图片总大小超过1GB，已停止处理，请拆分章节', { cause: error });
    }
  } finally {
    bitmap?.close();
  }
};

const processManga = async (
  sources: ReadonlyArray<ImportSource>,
  originalSources: ReadonlyArray<string> = [],
): Promise<void> => {
  const originals = new Set(originalSources);
  for (const { name } of sources) {
    if (!isMangaImage(name)) {
      throw new Error(`不支持的漫画文件：${name}，请选择图片`);
    }
  }
  const images = sources.toSorted((a, b) => naturalFileOrder(a.name, b.name));
  if (images.length === 0) {
    throw new Error('没有找到支持的图片');
  }
  if (images.length > MAX_MANGA_PREPROCESS_FILES) {
    throw new Error(`单次最多处理${MAX_MANGA_PREPROCESS_FILES}张图片，请拆分章节`);
  }
  if (new Set(images.map((image) => image.name)).size !== images.length) {
    throw new Error('存在重名图片，请检查文件');
  }
  const state = { totalBytes: 0 };
  for (const [index, image] of images.entries()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序解码单张漫画图片以限制 Worker 内存峰值
    await processMangaImage(image, index, images.length, originals, state);
  }
};

const processNovelSource = async (
  source: ImportSource,
  index: number,
  total: number,
): Promise<void> => {
  send({
    type: 'progress',
    message: `正在解析 ${source.name}`,
    done: index,
    total,
  });
  let sourceHash = '';
  try {
    if (!DOCX_EXT_REGEX.test(source.name)) {
      throw new Error('小说仅支持 DOCX');
    }
    sourceHash = await digestBlob(source.file);
    const images: Array<WorkerNovelImage> = [];
    let imageNo = 0;
    const result = await mammoth.convertToHtml(
      { arrayBuffer: await source.file.arrayBuffer() },
      {
        convertImage: mammoth.images.imgElement(async (image) => {
          const ext = IMAGE_CONTENT_TYPE_EXT[image.contentType];
          if (ext === undefined) {
            throw new Error(`文档包含不支持的插图格式：${image.contentType}`);
          }
          imageNo += 1;
          const name = `placeholder_${imageNo}.${ext}`;
          const base64 = await image.read('base64');
          const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
          images.push({
            name,
            blob: new Blob([bytes], { type: image.contentType }),
          });
          return { src: name.replace(FILE_EXT_PATTERN, '') };
        }),
      },
    );
    send({
      type: 'novel-item',
      sourceName: source.name,
      sourceHash,
      html: result.value,
      images: images.toSorted((a, b) => naturalFileOrder(a.name, b.name)),
    });
  } catch (error) {
    send({
      type: 'novel-item',
      sourceName: source.name,
      sourceHash,
      html: '',
      images: [],
      error: messageOf(error),
    });
  }
};

const processNovel = async (sources: ReadonlyArray<ImportSource>): Promise<void> => {
  if (sources.length > MAX_CHAPTERS_PER_BATCH) {
    throw new Error(`单次最多${MAX_CHAPTERS_PER_BATCH}个DOCX章节`);
  }
  for (const [index, source] of sources.entries()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序解析 DOCX 章节以限制内存占用并按顺序推送进度
    await processNovelSource(source, index, sources.length);
  }
};

const handleWorkerMessage = async ({ data }: MessageEvent<WorkerRequest>): Promise<void> => {
  try {
    if (data.type === 'manga') {
      await processManga(data.sources, data.originalSources);
    } else {
      await processNovel(data.sources);
    }
    send({ type: 'done' });
  } catch (error) {
    send({ type: 'error', message: messageOf(error) });
  }
};

const hasWorkerRequestData = (event: Event): event is MessageEvent<WorkerRequest> =>
  'data' in event;

self.addEventListener('message', (event: Event) => {
  if (hasWorkerRequestData(event)) {
    void handleWorkerMessage(event);
  }
});
