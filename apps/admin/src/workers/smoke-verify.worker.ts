import mammoth from 'mammoth';

interface WebpProbeRequest {
  readonly type: 'webp-probe';
  readonly source?: Blob;
}

interface DocxProbeRequest {
  readonly type: 'docx-probe';
  readonly fileName: string;
  readonly buffer: ArrayBuffer;
}

type SmokeWorkerRequest = WebpProbeRequest | DocxProbeRequest;

interface WebpProbeResponse {
  readonly type: 'webp-result';
  readonly mimeType: string;
  readonly byteLength: number;
  readonly width: number;
  readonly height: number;
}

interface DocxProbeResponse {
  readonly type: 'docx-result';
  readonly fileName: string;
  readonly html: string;
  readonly imageCount: number;
  readonly imageTypes: Array<string>;
  readonly warnings: Array<string>;
}

interface ErrorProbeResponse {
  readonly type: 'error';
  readonly message: string;
}

type SmokeWorkerResponse = WebpProbeResponse | DocxProbeResponse | ErrorProbeResponse;

const PROBE_CANVAS_SIZE = 64;
const WEBP_QUALITY = 0.9;

const send = (message: SmokeWorkerResponse): void => {
  self.postMessage(message);
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Worker 探针执行失败';

const runWebpProbe = async (source?: Blob): Promise<void> => {
  let bitmap: ImageBitmap | undefined;
  try {
    let width = PROBE_CANVAS_SIZE;
    let height = PROBE_CANVAS_SIZE;
    if (source !== undefined) {
      bitmap = await createImageBitmap(source);
      width = bitmap.width;
      height = bitmap.height;
    }

    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('无法创建 OffscreenCanvas 2D 上下文');
    }

    if (bitmap !== undefined) {
      context.drawImage(bitmap, 0, 0);
    } else {
      context.fillStyle = '#996866';
      context.fillRect(0, 0, width, height);
      context.fillStyle = '#f8f4f2';
      context.fillRect(16, 16, width - 32, height - 32);
    }

    const blob = await canvas.convertToBlob({
      type: 'image/webp',
      quality: WEBP_QUALITY,
    });
    if (blob.type !== 'image/webp') {
      throw new Error(`预期输出 image/webp，实际得到 ${blob.type || 'unknown'}`);
    }

    send({
      type: 'webp-result',
      mimeType: blob.type,
      byteLength: blob.size,
      width,
      height,
    });
  } finally {
    bitmap?.close();
  }
};

const runDocxProbe = async (fileName: string, buffer: ArrayBuffer): Promise<void> => {
  const imageTypes: Array<string> = [];
  let imageIndex = 0;

  const result = await mammoth.convertToHtml(
    { arrayBuffer: buffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        const bytes = await image.readAsArrayBuffer();
        if (bytes.byteLength === 0) {
          throw new Error(`DOCX 第 ${imageIndex + 1} 张插图内容为空`);
        }
        imageIndex += 1;
        imageTypes.push(image.contentType);
        return { src: `probe-image-${imageIndex}` };
      }),
    },
  );

  send({
    type: 'docx-result',
    fileName,
    html: result.value,
    imageCount: imageIndex,
    imageTypes,
    warnings: result.messages.map((item) => `${item.type}: ${item.message}`),
  });
};

const handleMessage = async (request: SmokeWorkerRequest): Promise<void> => {
  try {
    if (request.type === 'webp-probe') {
      await runWebpProbe(request.source);
      return;
    }
    await runDocxProbe(request.fileName, request.buffer);
  } catch (error: unknown) {
    send({
      type: 'error',
      message: messageOf(error),
    });
  }
};

self.addEventListener('message', (event: MessageEvent<SmokeWorkerRequest>) => {
  void handleMessage(event.data);
});
