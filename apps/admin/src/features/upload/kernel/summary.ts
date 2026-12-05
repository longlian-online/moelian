export type UploadSummaryState = 'Pending' | 'Uploading' | 'Uploaded' | 'Failed';

export interface UploadSummaryItem {
  readonly size: number;
  readonly state?: UploadSummaryState;
  readonly progress?: number;
}

export interface UploadSummary {
  readonly state: UploadSummaryState;
  readonly progress: number;
}

/** 按文件字节数加权计算章节进度，避免小文件数量主导百分比。 */
export const summarizeUpload = (files: ReadonlyArray<UploadSummaryItem>): UploadSummary => {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  const progress =
    total > 0
      ? Math.floor(
          files.reduce(
            (sum, file) =>
              sum + file.size * (file.state === 'Uploaded' ? 100 : (file.progress ?? 0)),
            0,
          ) / total,
        )
      : 0;
  const state: UploadSummaryState = files.some((file) => file.state === 'Failed')
    ? 'Failed'
    : files.length > 0 && files.every((file) => file.state === 'Uploaded')
      ? 'Uploaded'
      : files.some((file) => file.state === 'Uploading' || file.state === 'Uploaded')
        ? 'Uploading'
        : 'Pending';
  return { state, progress };
};
