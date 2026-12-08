import { useEffect, useRef, useState } from 'react';

export interface UseCoverCropReturn {
  readonly coverFile: File | null;
  readonly previewUrl: string | null;
  readonly cropDialogOpen: boolean;
  readonly cropSourceUrl: string | null;
  readonly sourceFileName: string;
  readonly selectFile: (file: File | null) => void;
  readonly confirmCrop: (file: File) => void;
  readonly cancelCrop: () => void;
  readonly clearCover: () => void;
}

/** 封面选择与裁剪结果分离，严格回收原图与预览 ObjectURL。 */
export const useCoverCrop = (): UseCoverCropReturn => {
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [cropDialogOpen, setCropDialogOpen] = useState(false);
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [sourceFileName, setSourceFileName] = useState('');

  const cropSourceUrlRef = useRef<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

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
    },
    [],
  );

  const selectFile = (file: File | null): void => {
    revokeCropSource();
    if (file === null) {
      setCropSourceUrl(null);
      setSourceFileName('');
      setCropDialogOpen(false);
      return;
    }
    const nextSourceUrl = URL.createObjectURL(file);
    cropSourceUrlRef.current = nextSourceUrl;
    setCropSourceUrl(nextSourceUrl);
    setSourceFileName(file.name);
    setCropDialogOpen(true);
  };

  const confirmCrop = (file: File): void => {
    revokeCropSource();
    revokePreview();
    const nextPreviewUrl = URL.createObjectURL(file);
    previewUrlRef.current = nextPreviewUrl;
    setCropSourceUrl(null);
    setSourceFileName('');
    setCropDialogOpen(false);
    setCoverFile(file);
    setPreviewUrl(nextPreviewUrl);
  };

  const cancelCrop = (): void => {
    revokeCropSource();
    setCropSourceUrl(null);
    setSourceFileName('');
    setCropDialogOpen(false);
  };

  const clearCover = (): void => {
    revokeCropSource();
    revokePreview();
    setCropSourceUrl(null);
    setSourceFileName('');
    setCropDialogOpen(false);
    setCoverFile(null);
    setPreviewUrl(null);
  };

  return {
    coverFile,
    previewUrl,
    cropDialogOpen,
    cropSourceUrl,
    sourceFileName,
    selectFile,
    confirmCrop,
    cancelCrop,
    clearCover,
  };
};
