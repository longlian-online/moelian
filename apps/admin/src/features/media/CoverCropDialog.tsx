import { Button, Modal, Slider, Spinner, toast } from '@heroui/react';
import { Crop, RotateCcw, RotateCw, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { useState } from 'react';
import Cropper from 'react-easy-crop';
import type { Area, Point } from 'react-easy-crop';

import { formatAdminUploadError, uploadEngine } from '@/features/upload/engine';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import type { AdminSingleAssetProfileKey } from '@moelian/contracts/common';
import { isUploadAbortError } from '@moelian/upload-engine/client';
import type { RightAngleRotation } from '@moelian/upload-engine/client';

import type { StagedCropDialogBindings } from './useStagedMedia';

export type CoverCropDialogProps = StagedCropDialogBindings;

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.05;
const ZOOM_BUTTON_STEP = 0.2;
const INITIAL_CROP: Point = { x: 0, y: 0 };

const clampZoom = (zoom: number): number =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(zoom.toFixed(2))));

const normalizeRotation = (rotation: number): RightAngleRotation => {
  const snapped = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
  if (snapped === 90 || snapped === 180 || snapped === 270) {
    return snapped;
  }
  return 0;
};

interface CoverCropDialogBodyProps {
  imageSrc: string;
  sourceFile: File;
  compressionProfile: AdminSingleAssetProfileKey;
  aspect: number;
  cropShape: 'rect' | 'round';
  title: string;
  processing: boolean;
  onProcessingChange: (processing: boolean) => void;
  onConfirm: (file: File) => void;
  onCancel: () => void;
}

const CoverCropDialogBody = ({
  imageSrc,
  sourceFile,
  compressionProfile,
  aspect,
  cropShape,
  title,
  processing,
  onProcessingChange,
  onConfirm,
  onCancel,
}: CoverCropDialogBodyProps) => {
  const [crop, setCrop] = useState<Point>(INITIAL_CROP);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [rotation, setRotation] = useState<RightAngleRotation>(0);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);

  const handleReset = (): void => {
    setCrop(INITIAL_CROP);
    setZoom(MIN_ZOOM);
    setRotation(0);
  };

  const handleConfirm = async (): Promise<void> => {
    if (processing || croppedAreaPixels === null) {
      return;
    }
    onProcessingChange(true);
    try {
      const prepared = await uploadEngine.prepareAsset(sourceFile, {
        profile: compressionProfile,
        crop: croppedAreaPixels,
        rotation,
      });
      onProcessingChange(false);
      onConfirm(prepared.file);
    } catch (error: unknown) {
      onProcessingChange(false);
      if (isUploadAbortError(error)) {
        return;
      }
      toast.danger(formatAdminUploadError(error, '图片裁剪失败，请重试'));
    }
  };

  return (
    <>
      <Modal.CloseTrigger isDisabled={processing} />
      <Modal.Header>
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <Crop aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </Modal.Icon>
        <Modal.Heading>{title}</Modal.Heading>
      </Modal.Header>

      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          <div
            className="
              relative h-72 w-full overflow-hidden rounded-xl bg-foreground/92
              sm:h-80
            "
          >
            <Cropper
              aspect={aspect}
              crop={crop}
              cropShape={cropShape}
              image={imageSrc}
              maxZoom={MAX_ZOOM}
              minZoom={MIN_ZOOM}
              rotation={rotation}
              showGrid={cropShape === 'rect'}
              zoom={zoom}
              onCropChange={setCrop}
              onCropComplete={(_area, areaPixels) => setCroppedAreaPixels(areaPixels)}
              onRotationChange={(next) => setRotation(normalizeRotation(next))}
              onZoomChange={setZoom}
            />
          </div>

          <div
            className="
              flex flex-col gap-3 rounded-xl border border-separator bg-surface-secondary/50 px-3.5
              py-3
            "
          >
            <div className="flex items-center gap-2.5">
              <Button
                aria-label="缩小"
                isDisabled={processing || zoom <= MIN_ZOOM}
                isIconOnly
                size="sm"
                type="button"
                variant="ghost"
                onPress={() => setZoom((prev) => clampZoom(prev - ZOOM_BUTTON_STEP))}
              >
                <ZoomOut aria-hidden="true" className="size-4" strokeWidth={1.75} />
              </Button>

              <Slider
                aria-label="缩放比例"
                className="flex-1"
                isDisabled={processing}
                maxValue={MAX_ZOOM}
                minValue={MIN_ZOOM}
                step={ZOOM_STEP}
                value={zoom}
                onChange={(nextValue) => {
                  const resolved = Array.isArray(nextValue)
                    ? (nextValue[0] ?? MIN_ZOOM)
                    : nextValue;
                  setZoom(clampZoom(resolved));
                }}
              >
                <Slider.Track>
                  <Slider.Fill />
                  <Slider.Thumb />
                </Slider.Track>
              </Slider>

              <Button
                aria-label="放大"
                isDisabled={processing || zoom >= MAX_ZOOM}
                isIconOnly
                size="sm"
                type="button"
                variant="ghost"
                onPress={() => setZoom((prev) => clampZoom(prev + ZOOM_BUTTON_STEP))}
              >
                <ZoomIn aria-hidden="true" className="size-4" strokeWidth={1.75} />
              </Button>

              <span className="w-11 text-right text-xs font-medium text-muted tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Button
                  isDisabled={processing}
                  size="sm"
                  type="button"
                  variant="secondary"
                  onPress={() => setRotation((prev) => normalizeRotation(prev - 90))}
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  左转 90°
                </Button>
                <Button
                  isDisabled={processing}
                  size="sm"
                  type="button"
                  variant="secondary"
                  onPress={() => setRotation((prev) => normalizeRotation(prev + 90))}
                >
                  <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  右转 90°
                </Button>
              </div>

              <Button
                isDisabled={processing}
                size="sm"
                type="button"
                variant="tertiary"
                onPress={handleReset}
              >
                <Undo2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                重置
              </Button>
            </div>
          </div>
        </div>
      </Modal.Body>

      <Modal.Footer>
        <Button isDisabled={processing} type="button" variant="tertiary" onPress={onCancel}>
          取消
        </Button>
        <Button
          isDisabled={croppedAreaPixels === null}
          isPending={processing}
          type="button"
          variant="primary"
          onPress={() => void handleConfirm()}
        >
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>裁剪中…</span>
              </>
            ) : (
              '确认裁剪'
            )
          }
        </Button>
      </Modal.Footer>
    </>
  );
};

export const CoverCropDialog = ({
  open,
  imageSrc,
  sourceFile,
  compressionProfile,
  aspect,
  cropShape,
  title,
  onConfirm,
  onCancel,
}: CoverCropDialogProps) => {
  const [processing, setProcessing] = useState(false);
  const effectiveOpen = open && imageSrc !== null && sourceFile !== null;
  const openSession = useDialogOpenSession(effectiveOpen);

  return (
    <Modal.Backdrop
      isDismissable={!processing}
      isKeyboardDismissDisabled={processing}
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !processing) {
          onCancel();
        }
      }}
    >
      <Modal.Container placement="center" size="md">
        <Modal.Dialog className="sm:max-w-135">
          {imageSrc !== null && sourceFile !== null ? (
            <CoverCropDialogBody
              key={`${openSession}-${imageSrc}`}
              aspect={aspect}
              compressionProfile={compressionProfile}
              cropShape={cropShape}
              imageSrc={imageSrc}
              processing={processing}
              sourceFile={sourceFile}
              title={title}
              onCancel={onCancel}
              onConfirm={onConfirm}
              onProcessingChange={setProcessing}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
