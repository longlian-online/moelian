const FILE_EXT_REGEX = /\.[^.]+$/;

export const croppedCoverFile = async (
  canvas: Pick<HTMLCanvasElement, 'toBlob'>,
  name: string,
): Promise<File> => {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (!result) reject(new Error('无法生成裁剪图片'));
        else if (result.type !== 'image/webp') reject(new Error('当前浏览器不支持 WebP 编码'));
        else resolve(result);
      },
      'image/webp',
      0.9,
    );
  });
  const base = name.replace(FILE_EXT_REGEX, '') || 'cover';
  return new File([blob], `${base}-cropped.webp`, {
    type: 'image/webp',
    lastModified: Date.now(),
  });
};
