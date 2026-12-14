import { toast } from '@heroui/react';
import { useState } from 'react';
import type { DragEvent } from 'react';

import { extractFileExtension, isAllowedSingleAssetExt } from '@moelian/contracts/common';
import { ADMIN_ASSET_ACCEPT } from '@moelian/upload-engine/client';

const ACCEPTED_IMAGE_MIMES = new Set(ADMIN_ASSET_ACCEPT.split(','));
const EXTENSION_FALLBACK_MIMES = new Set(['application/octet-stream', 'image/jpg']);
const UNSUPPORTED_IMAGE_MESSAGE = '请拖入 WebP、PNG、JPG 或 AVIF 格式的图片';

const hasExternalFiles = (event: DragEvent<HTMLElement>): boolean =>
  event.dataTransfer.types.includes('Files') || event.dataTransfer.files.length > 0;

const isAcceptedImageFile = (file: File): boolean => {
  const mime = file.type.trim().toLowerCase();
  if (mime.length > 0 && !EXTENSION_FALLBACK_MIMES.has(mime)) {
    return ACCEPTED_IMAGE_MIMES.has(mime);
  }
  return isAllowedSingleAssetExt(extractFileExtension(file.name));
};

export interface UseImageFileDropOptions {
  isDisabled: boolean;
  onFile: (file: File) => void;
}

interface ImageFileDropProps {
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragLeave: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
}

export interface UseImageFileDropReturn {
  isDraggingOver: boolean;
  dropProps: ImageFileDropProps;
}

/** 为单图上传区域提供外部文件拖入高亮与格式校验；多文件拖入时取第一张合规图片。 */
export const useImageFileDrop = ({
  isDisabled,
  onFile,
}: UseImageFileDropOptions): UseImageFileDropReturn => {
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  if (isDisabled && isDraggingOver) {
    setIsDraggingOver(false);
  }

  const onDragOver = (event: DragEvent<HTMLElement>): void => {
    if (!hasExternalFiles(event)) {
      return;
    }
    event.preventDefault();
    if (isDisabled) {
      event.dataTransfer.dropEffect = 'none';
      if (isDraggingOver) {
        setIsDraggingOver(false);
      }
      return;
    }
    event.dataTransfer.dropEffect = 'copy';
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const onDragLeave = (event: DragEvent<HTMLElement>): void => {
    if (
      !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
    ) {
      setIsDraggingOver(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLElement>): void => {
    setIsDraggingOver(false);
    if (!hasExternalFiles(event)) {
      return;
    }
    event.preventDefault();
    if (isDisabled) {
      return;
    }
    const droppedFiles = [...event.dataTransfer.files];
    if (droppedFiles.length === 0) {
      return;
    }
    const imageFile = droppedFiles.find(isAcceptedImageFile);
    if (imageFile === undefined) {
      toast.warning(UNSUPPORTED_IMAGE_MESSAGE);
      return;
    }
    onFile(imageFile);
  };

  return {
    isDraggingOver: !isDisabled && isDraggingOver,
    dropProps: { onDragOver, onDragLeave, onDrop },
  };
};
