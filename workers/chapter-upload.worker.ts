import mammoth from 'mammoth';

import type { ImportSource, WorkerRequest, WorkerResponse } from '../shared/types/upload-worker';
import { digestBlob, isMangaImage, naturalFileOrder } from '../utils/upload/import';

const send = (message: WorkerResponse) => self.postMessage(message);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : '文件处理失败');
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
const DOCX_EXT_REGEX = /\.docx$/i;
const FILE_EXT_REGEX = /\.[^.]+$/;

const processMangaImage = async (
  image: ImportSource,
  index: number,
  total: number,
  originals: Set<string>,
  state: { totalBytes: number },
) => {
  let bitmap: ImageBitmap | undefined;
  let source: Blob | undefined;
  send({
    type: 'progress',
    message: `正在转换 ${image.name}`,
    done: index,
    total,
  });
  try {
    source = image.file;
    state.totalBytes += source.size;
    if (state.totalBytes > MAX_TOTAL_BYTES) throw Error('图片总大小超过1GB，请拆分章节');
    const sourceHash = await digestBlob(source);
    if (originals.has(image.name)) {
      if (source.size > 50 * 1024 * 1024) throw Error('原图不能超过50MB，请选择更小的文件');
      send({
        type: 'manga-item',
        file: {
          sourceName: image.name,
          blob: source,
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
    )
      throw Error('当前浏览器不支持后台图片转换，请使用新版 Chrome / Edge');
    bitmap = await createImageBitmap(source);
    if (bitmap.width > 16383 || bitmap.height > 16383 || bitmap.width * bitmap.height > 60_000_000)
      throw Error('图片尺寸过大，请先分割图片（最长边16383像素，最多6000万像素）');
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) throw Error('无法创建图片画布');
    context.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({
      type: 'image/webp',
      quality: 0.9,
    });
    if (blob.type !== 'image/webp') throw Error('浏览器无法生成 WebP，请更换浏览器');
    const useOriginal = blob.size >= source.size;
    const output = useOriginal ? source : blob;
    if (output.size > 50 * 1024 * 1024) throw Error('上传图片不能超过50MB，请选择更小的文件');
    send({
      type: 'manga-item',
      file: {
        sourceName: image.name,
        blob: output,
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
        hash: '',
        sourceHash: source ? await digestBlob(source) : '',
        error: messageOf(error),
        original: originals.has(image.name),
      },
    });
    if (state.totalBytes > MAX_TOTAL_BYTES)
      throw Error('图片总大小超过1GB，已停止处理，请拆分章节', { cause: error });
  } finally {
    bitmap?.close();
  }
};

/** 顺序处理漫画图片以限制解码内存，逐张返回最终上传文件。 */
const manga = async (sources: Array<ImportSource>, originalSources: Array<string> = []) => {
  const originals = new Set(originalSources);
  for (const { name } of sources) {
    if (!isMangaImage(name)) throw Error(`不支持的漫画文件：${name}，请选择图片`);
  }
  const images = sources.toSorted((a, b) => naturalFileOrder(a.name, b.name));
  if (!images.length) throw Error('没有找到支持的图片');
  if (images.length > 1000) throw Error('单次最多处理1000张图片，请拆分章节');
  if (new Set(images.map((image) => image.name)).size !== images.length)
    throw Error('存在重名图片，请检查文件');
  const state = { totalBytes: 0 };
  for (const [i, image] of images.entries()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序解码单张漫画图片以限制 Worker 内存峰值
    await processMangaImage(image, i, images.length, originals, state);
  }
};

const processNovelSource = async (source: ImportSource, index: number, total: number) => {
  send({
    type: 'progress',
    message: `正在解析 ${source.name}`,
    done: index,
    total,
  });
  let sourceHash = '';
  try {
    if (!DOCX_EXT_REGEX.test(source.name)) throw Error('小说仅支持 DOCX');
    sourceHash = await digestBlob(source.file);
    const images: Array<{ name: string; blob: Blob }> = [];
    let imageNo = 0;
    const result = await mammoth.convertToHtml(
      { arrayBuffer: await source.file.arrayBuffer() },
      {
        convertImage: mammoth.images.imgElement(async (image) => {
          const ext = (
            {
              'image/png': 'png',
              'image/jpeg': 'jpg',
              'image/gif': 'gif',
              'image/webp': 'webp',
              'image/bmp': 'bmp',
              'image/avif': 'avif',
            } as Record<string, string>
          )[image.contentType];
          if (!ext) throw Error(`文档包含不支持的插图格式：${image.contentType}`);
          const name = `placeholder_${++imageNo}.${ext}`;
          const base64 = await image.read('base64');
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          images.push({
            name,
            blob: new Blob([bytes], { type: image.contentType }),
          });
          return { src: name.replace(FILE_EXT_REGEX, '') };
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

/** 提取 DOCX 正文与原格式插图，用占位符保持插图位置。 */
const novel = async (sources: Array<ImportSource>) => {
  if (sources.length > 100) throw Error('单次最多100个DOCX章节');
  for (const [i, source] of sources.entries()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序解析 DOCX 章节以限制内存占用并按顺序推送进度
    await processNovelSource(source, i, sources.length);
  }
};
const handleWorkerMessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    if (data.type === 'manga') await manga(data.sources, data.originalSources);
    else await novel(data.sources);
    send({ type: 'done' });
  } catch (error) {
    send({ type: 'error', message: messageOf(error) });
  }
};

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  void handleWorkerMessage(event);
});
