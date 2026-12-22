import { safe } from '@orpc/client';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import { formatAdminUploadError, uploadEngine } from '@/features/upload/engine';
import { isSessionInvalidatedError } from '@/lib/orpc/client';
import type { AdminSingleAssetProfileKey } from '@moelian/contracts/common';
import { formatTransferSpeed, isUploadAbortError } from '@moelian/upload-engine/client';

import { MEDIA_PRESETS } from './media-presets';
import type { MediaPreset, MediaPresetKey } from './media-presets';

export interface UploadProgress {
  percent: number;
  speed: string;
  loaded: number;
  total: number;
}

export type StagedMediaState<TMeta = undefined> =
  | { kind: 'unchanged' }
  | { kind: 'staged'; file: File; previewUrl: string; meta?: TMeta }
  | { kind: 'cleared' };

type MediaSubmitResolution =
  | { status: 'ready'; resourceId: number | null | undefined }
  | { status: 'aborted' }
  | { status: 'session-invalidated' }
  | { status: 'error'; message: string };

export interface StagedCropDialogBindings {
  open: boolean;
  imageSrc: string | null;
  sourceFile: File | null;
  compressionProfile: AdminSingleAssetProfileKey;
  aspect: number;
  cropShape: 'rect' | 'round';
  title: string;
  onConfirm: (file: File) => void;
  onCancel: () => void;
}

interface UseStagedMediaOptions<TMeta = undefined> {
  preset: MediaPresetKey;
  createCroppedMeta?: (file: File) => TMeta;
  onCropOpenChange?: (open: boolean) => void;
  onChange?: () => void;
}

interface UseStagedMediaReturn<TMeta = undefined> {
  presetConfig: MediaPreset;
  state: StagedMediaState<TMeta>;
  uploadProgress: UploadProgress | null;
  cropDialogProps: StagedCropDialogBindings;
  resolvePreviewUrl: (existingUrl: string | null | undefined) => string | null;
  selectFile: (file: File | null) => void;
  handleFileInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  confirmCrop: (file: File) => void;
  cancelCrop: () => void;
  stageFile: (file: File, meta?: TMeta) => void;
  markCleared: () => void;
  reset: () => void;
  resolveForSubmit: (
    initialResourceId: number | null | undefined,
    fallbackErrorMessage?: string,
  ) => Promise<MediaSubmitResolution>;
  abortUpload: () => boolean;
  invalidateUploadCache: () => void;
}

interface CachedUpload {
  file: File;
  resourceId: number;
}

/** 统一编排本地选图裁剪、独占 ObjectURL 生命周期、清除/复位状态机与按 File 引用缓存的提交期延迟直传。 */
export const useStagedMedia = <TMeta = undefined>({
  preset,
  createCroppedMeta,
  onCropOpenChange,
  onChange,
}: UseStagedMediaOptions<TMeta>): UseStagedMediaReturn<TMeta> => {
  const presetConfig = MEDIA_PRESETS[preset];

  const [state, setState] = useState<StagedMediaState<TMeta>>({ kind: 'unchanged' });
  const [cropDialogOpen, setCropDialogOpen] = useState(false);
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [cropSourceFile, setCropSourceFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);

  const stagedStateRef = useRef<StagedMediaState<TMeta>>({ kind: 'unchanged' });
  const cropOpenRef = useRef(false);
  const cropSourceUrlRef = useRef<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const cachedUploadRef = useRef<CachedUpload | null>(null);

  const revokeCropSource = (): void => {
    if (cropSourceUrlRef.current !== null) {
      URL.revokeObjectURL(cropSourceUrlRef.current);
      cropSourceUrlRef.current = null;
    }
  };

  const revokePreview = (): void => {
    if (previewUrlRef.current !== null) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  };

  // 退场过渡期保留 cropSourceUrl，由下次选图或组件卸载时统一 revoke，避免关闭瞬间裁剪弹窗坍缩。
  const closeCropSession = (): void => {
    setCropDialogOpen(false);
    if (cropOpenRef.current) {
      cropOpenRef.current = false;
      onCropOpenChange?.(false);
    }
  };

  const invalidateUploadCache = (): void => {
    cachedUploadRef.current = null;
  };

  const abortUpload = (): boolean => {
    if (uploadAbortRef.current === null) {
      return false;
    }
    uploadAbortRef.current.abort();
    uploadAbortRef.current = null;
    setUploadProgress(null);
    return true;
  };

  useEffect(
    () => () => {
      if (cropSourceUrlRef.current !== null) {
        URL.revokeObjectURL(cropSourceUrlRef.current);
        cropSourceUrlRef.current = null;
      }
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
    },
    [],
  );

  const selectFile = (file: File | null): void => {
    if (file === null) {
      closeCropSession();
      return;
    }
    onChange?.();
    revokeCropSource();
    const nextSourceUrl = URL.createObjectURL(file);
    cropSourceUrlRef.current = nextSourceUrl;
    cropOpenRef.current = true;
    setCropSourceUrl(nextSourceUrl);
    setCropSourceFile(file);
    setCropDialogOpen(true);
    onCropOpenChange?.(true);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (file === null) {
      return;
    }
    selectFile(file);
  };

  const stageFile = (file: File, meta?: TMeta): void => {
    closeCropSession();
    revokePreview();
    invalidateUploadCache();
    const nextPreviewUrl = URL.createObjectURL(file);
    previewUrlRef.current = nextPreviewUrl;
    const nextState: StagedMediaState<TMeta> = {
      kind: 'staged',
      file,
      previewUrl: nextPreviewUrl,
      meta,
    };
    stagedStateRef.current = nextState;
    setState(nextState);
    onChange?.();
  };

  const confirmCrop = (file: File): void => {
    stageFile(file, createCroppedMeta?.(file));
  };

  const cancelCrop = (): void => {
    closeCropSession();
  };

  const markCleared = (): void => {
    closeCropSession();
    revokePreview();
    invalidateUploadCache();
    const nextState: StagedMediaState<TMeta> = { kind: 'cleared' };
    stagedStateRef.current = nextState;
    setState(nextState);
    onChange?.();
  };

  const reset = (): void => {
    closeCropSession();
    revokePreview();
    invalidateUploadCache();
    const nextState: StagedMediaState<TMeta> = { kind: 'unchanged' };
    stagedStateRef.current = nextState;
    setState(nextState);
    onChange?.();
  };

  const resolvePreviewUrl = (existingUrl: string | null | undefined): string | null => {
    if (state.kind === 'staged') {
      return state.previewUrl;
    }
    if (state.kind === 'cleared') {
      return null;
    }
    return existingUrl ?? null;
  };

  const resolveForSubmit = async (
    initialResourceId: number | null | undefined,
    fallbackErrorMessage: string = presetConfig.uploadFallbackMessage,
  ): Promise<MediaSubmitResolution> => {
    const current = stagedStateRef.current;
    if (current.kind === 'unchanged') {
      return { status: 'ready', resourceId: initialResourceId };
    }
    if (current.kind === 'cleared') {
      return { status: 'ready', resourceId: null };
    }

    const { file } = current;
    if (cachedUploadRef.current?.file === file) {
      return { status: 'ready', resourceId: cachedUploadRef.current.resourceId };
    }

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadProgress({
      percent: 0,
      speed: formatTransferSpeed(0),
      loaded: 0,
      total: file.size,
    });

    const { data, error } = await safe(
      uploadEngine.uploadAsset(file, {
        kind: presetConfig.bizType,
        profile: presetConfig.compressionProfile,
        signal: controller.signal,
        onProgress: (percent, detail) => {
          if (uploadAbortRef.current !== controller) {
            return;
          }
          setUploadProgress({
            percent,
            speed: formatTransferSpeed(detail.bytesPerSecond),
            loaded: detail.loaded,
            total: detail.total,
          });
        },
      }),
    );

    if (uploadAbortRef.current === controller) {
      uploadAbortRef.current = null;
      setUploadProgress(null);
    }

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return { status: 'session-invalidated' };
      }
      if (isUploadAbortError(error, controller.signal)) {
        return { status: 'aborted' };
      }
      return {
        status: 'error',
        message: formatAdminUploadError(error, fallbackErrorMessage),
      };
    }

    cachedUploadRef.current = { file, resourceId: data.resourceId };
    return { status: 'ready', resourceId: data.resourceId };
  };

  const cropDialogProps: StagedCropDialogBindings = {
    open: cropDialogOpen,
    imageSrc: cropSourceUrl,
    sourceFile: cropSourceFile,
    compressionProfile: presetConfig.compressionProfile,
    aspect: presetConfig.aspect,
    cropShape: presetConfig.cropShape,
    title: presetConfig.cropTitle,
    onConfirm: confirmCrop,
    onCancel: cancelCrop,
  };

  return {
    presetConfig,
    state,
    uploadProgress,
    cropDialogProps,
    resolvePreviewUrl,
    selectFile,
    handleFileInputChange,
    confirmCrop,
    cancelCrop,
    stageFile,
    markCleared,
    reset,
    resolveForSubmit,
    abortUpload,
    invalidateUploadCache,
  };
};
