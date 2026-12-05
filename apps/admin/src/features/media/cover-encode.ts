export interface PixelCropArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const COVER_WEBP_QUALITY = 0.9;
export const WEBP_MIME_TYPE = 'image/webp';

const FILE_EXT_REGEX = /\.[^.]+$/;

export const loadImageElement = (imageSrc: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    if (!imageSrc.startsWith('blob:') && !imageSrc.startsWith('data:')) {
      image.crossOrigin = 'anonymous';
    }
    image.addEventListener('load', () => resolve(image), { once: true });
    image.addEventListener('error', () => reject(new Error('无法加载待裁剪图片')), { once: true });
    image.src = imageSrc;
  });

export const encodeCanvasToWebpFile = async (
  canvas: Pick<HTMLCanvasElement, 'toBlob'>,
  outputFileName: string,
  emptyBlobMessage: string,
): Promise<File> => {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (!result) {
          reject(new Error(emptyBlobMessage));
        } else if (result.type !== WEBP_MIME_TYPE) {
          reject(new Error('当前浏览器不支持 WebP 编码'));
        } else {
          resolve(result);
        }
      },
      WEBP_MIME_TYPE,
      COVER_WEBP_QUALITY,
    );
  });
  return new File([blob], outputFileName, {
    type: WEBP_MIME_TYPE,
    lastModified: Date.now(),
  });
};

export const croppedCoverFile = (
  canvas: Pick<HTMLCanvasElement, 'toBlob'>,
  name: string,
): Promise<File> => {
  const base = name.replace(FILE_EXT_REGEX, '') || 'cover';
  return encodeCanvasToWebpFile(canvas, `${base}-cropped.webp`, '无法生成裁剪图片');
};

export const renderCroppedImageToCanvas = async (
  imageSrc: string,
  pixelCrop: PixelCropArea,
  rotation = 0,
): Promise<HTMLCanvasElement> => {
  const image = await loadImageElement(imageSrc);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;

  const targetWidth = Math.max(1, Math.round(pixelCrop.width));
  const targetHeight = Math.max(1, Math.round(pixelCrop.height));
  const normalizedRotation = ((rotation % 360) + 360) % 360;

  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = targetWidth;
  outputCanvas.height = targetHeight;
  const outputCtx = outputCanvas.getContext('2d');
  if (outputCtx === null) {
    throw new Error('无法创建裁剪画布上下文');
  }

  if (normalizedRotation === 0) {
    outputCtx.drawImage(
      image,
      pixelCrop.x,
      pixelCrop.y,
      pixelCrop.width,
      pixelCrop.height,
      0,
      0,
      targetWidth,
      targetHeight,
    );
    return outputCanvas;
  }

  const radians = (normalizedRotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const rotatedWidth = Math.max(1, Math.round(cos * naturalWidth + sin * naturalHeight));
  const rotatedHeight = Math.max(1, Math.round(sin * naturalWidth + cos * naturalHeight));

  const rotatedCanvas = document.createElement('canvas');
  rotatedCanvas.width = rotatedWidth;
  rotatedCanvas.height = rotatedHeight;
  const rotatedCtx = rotatedCanvas.getContext('2d');
  if (rotatedCtx === null) {
    throw new Error('无法创建旋转画布上下文');
  }

  rotatedCtx.translate(rotatedWidth / 2, rotatedHeight / 2);
  rotatedCtx.rotate(radians);
  rotatedCtx.translate(-naturalWidth / 2, -naturalHeight / 2);
  rotatedCtx.drawImage(image, 0, 0);

  outputCtx.drawImage(
    rotatedCanvas,
    pixelCrop.x,
    pixelCrop.y,
    pixelCrop.width,
    pixelCrop.height,
    0,
    0,
    targetWidth,
    targetHeight,
  );
  return outputCanvas;
};

export const cropImageToWebpFile = async (
  imageSrc: string,
  pixelCrop: PixelCropArea,
  fileName: string,
  rotation = 0,
): Promise<File> => {
  const canvas = await renderCroppedImageToCanvas(imageSrc, pixelCrop, rotation);
  return croppedCoverFile(canvas, fileName);
};
