/** 按文件字节数加权计算章节进度，避免小文件数量主导百分比。 */
export const summarizeUpload = (
  files: Array<{ size: number; state?: string; progress?: number }>,
) => {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  const progress = total
    ? Math.floor(
        files.reduce(
          (sum, file) => sum + file.size * (file.state === 'Uploaded' ? 100 : (file.progress ?? 0)),
          0,
        ) / total,
      )
    : 0;
  const state = files.some((file) => file.state === 'Failed')
    ? 'Failed'
    : files.length && files.every((file) => file.state === 'Uploaded')
      ? 'Uploaded'
      : files.some((file) => file.state === 'Uploading' || file.state === 'Uploaded')
        ? 'Uploading'
        : 'Pending';
  return { state, progress };
};
