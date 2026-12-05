import { toast } from '@heroui/react';

import type { AdminWorkListItem } from '@moelian/contracts/admin';

export type WorkUploadTarget = Pick<AdminWorkListItem, 'id' | 'title' | 'contentType' | 'status'>;

export interface WorkUploadEntry {
  readonly openUploadForWork: (target: WorkUploadTarget) => void;
  readonly isUploadCenterReady: boolean;
}

const UPLOAD_PLACEHOLDER_MESSAGE = '全局上传中心将在上传工作流接入后启用，可先在工作室整理作品资料';

// TODO(admin, Slice 7): 单点替换为 useUploadCenterStore.getState().openBatchImport(...)。
export const useWorkUploadEntry = (): WorkUploadEntry => ({
  isUploadCenterReady: false,
  openUploadForWork: () => {
    toast.info(UPLOAD_PLACEHOLDER_MESSAGE);
  },
});
