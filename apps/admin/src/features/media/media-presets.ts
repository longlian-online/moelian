import { IMAGE_COMPRESSION_PROFILES } from '@moelian/contracts/common';
import type {
  AdminResourceUploadType,
  AdminSingleAssetProfileKey,
} from '@moelian/contracts/common';

export const WORK_COVER_DIMENSIONS = {
  width: IMAGE_COMPRESSION_PROFILES.workDefaultCover.maxWidth,
  height: IMAGE_COMPRESSION_PROFILES.workDefaultCover.maxHeight,
} as const;

export interface MediaPreset {
  readonly bizType: AdminResourceUploadType;
  readonly compressionProfile: AdminSingleAssetProfileKey;
  readonly aspect: number;
  readonly cropShape: 'rect' | 'round';
  readonly cropTitle: string;
  readonly uploadFallbackMessage: string;
  readonly uploadCancelledMessage: string;
  readonly uploadProgressLabel: string;
  readonly uploadProgressAriaLabel: string;
}

export const MEDIA_PRESETS = {
  avatar: {
    bizType: 'Avatar',
    compressionProfile: 'adminAvatar',
    aspect:
      IMAGE_COMPRESSION_PROFILES.adminAvatar.maxWidth /
      IMAGE_COMPRESSION_PROFILES.adminAvatar.maxHeight,
    cropShape: 'round',
    cropTitle: '裁剪头像',
    uploadFallbackMessage: '头像上传失败，请稍后重试',
    uploadCancelledMessage: '已取消头像上传',
    uploadProgressLabel: '正在上传头像',
    uploadProgressAriaLabel: '头像上传进度',
  },
  tagCover: {
    bizType: 'Cover',
    compressionProfile: 'tagCover',
    aspect:
      IMAGE_COMPRESSION_PROFILES.tagCover.maxWidth / IMAGE_COMPRESSION_PROFILES.tagCover.maxHeight,
    cropShape: 'rect',
    cropTitle: '裁剪标签封面',
    uploadFallbackMessage: '封面上传失败，请稍后重试',
    uploadCancelledMessage: '已取消封面上传',
    uploadProgressLabel: '正在上传封面',
    uploadProgressAriaLabel: '标签封面上传进度',
  },
  workCover: {
    bizType: 'Cover',
    compressionProfile: 'workCover',
    aspect: WORK_COVER_DIMENSIONS.width / WORK_COVER_DIMENSIONS.height,
    cropShape: 'rect',
    cropTitle: `裁剪作品封面（${WORK_COVER_DIMENSIONS.width}:${WORK_COVER_DIMENSIONS.height}）`,
    uploadFallbackMessage: '封面上传失败，请稍后重试',
    uploadCancelledMessage: '已取消封面上传',
    uploadProgressLabel: '正在上传封面',
    uploadProgressAriaLabel: '作品封面上传进度',
  },
} as const satisfies Record<string, MediaPreset>;

export type MediaPresetKey = keyof typeof MEDIA_PRESETS;
