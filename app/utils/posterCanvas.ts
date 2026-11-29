export const roundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number | DOMPointInit | Array<number | DOMPointInit>,
) => {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
};

export const loadImage = (src: string, crossOrigin?: 'anonymous'): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    if (crossOrigin) image.crossOrigin = crossOrigin;
    image.addEventListener('load', () => resolve(image), { once: true });
    image.addEventListener('error', reject, { once: true });
    image.src = src;
  });

export const drawImageContain = (
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement | HTMLCanvasElement,
  x: number,
  y: number,
  width: number,
  height: number,
) => {
  const imageWidth = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const imageHeight = 'naturalHeight' in image ? image.naturalHeight : image.height;
  const scale = Math.min(width / imageWidth, height / imageHeight);
  const drawWidth = imageWidth * scale;
  const drawHeight = imageHeight * scale;
  ctx.drawImage(
    image,
    x + (width - drawWidth) / 2,
    y + (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
};

export const createPosterFileName = (title: string, suffix: string) => {
  const safeTitle = title.replace(/[\\/:*?"<>|]/g, '-');
  return `${safeTitle}-${suffix}.png`;
};

export const downloadPosterImage = (dataUrl: string, title: string, suffix: string) => {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = createPosterFileName(title, suffix);
  document.body.appendChild(link);
  link.click();
  link.remove();
};

export const canSharePosterImage = (): boolean => {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof File === 'undefined') return false;
  if (typeof navigator.canShare !== 'function') return true;
  try {
    const probe = new File([new Uint8Array([1])], 'poster.png', { type: 'image/png' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
};

export const createPosterImageFile = async (
  canvas: HTMLCanvasElement,
  title: string,
  suffix: string,
): Promise<File | null> => {
  if (typeof File === 'undefined') return null;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  return new File([blob], createPosterFileName(title, suffix), { type: 'image/png' });
};

const isAbortError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError';

export const sharePosterImageFile = async (
  file: File,
): Promise<'shared' | 'aborted' | 'unsupported'> => {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
    return 'unsupported';
  }
  try {
    // 仅传递图片文件，避免移动端系统分享面板降级为纯文本或链接卡片。
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (error: unknown) {
    if (isAbortError(error)) return 'aborted';
    throw error;
  }
};
