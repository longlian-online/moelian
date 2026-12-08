import { Button, Modal, Slider, Spinner, toast } from '@heroui/react';
import { Crop, RotateCcw, RotateCw, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { useState } from 'react';
import Cropper from 'react-easy-crop';
import type { Area, Point } from 'react-easy-crop';

import { useDialogOpenSession } from '@/lib/ui-hooks';

import { cropImageToWebpFile } from './cover-encode';

export const AVATAR_ASPECT_RATIO = 1;
export const TAG_COVER_ASPECT_RATIO = 4 / 3;

export interface CoverCropDialogProps {
  readonly open: boolean;
  readonly imageSrc: string | null;
  readonly fileName: string;
  readonly aspect?: number;
  readonly cropShape?: 'rect' | 'round';
  readonly title?: string;
  readonly onConfirm: (file: File) => void;
  readonly onCancel: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.05;
const ZOOM_BUTTON_STEP = 0.2;
const INITIAL_CROP: Point = { x: 0, y: 0 };

const clampZoom = (zoom: number): number =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(zoom.toFixed(2))));

const normalizeRotation = (rotation: number): number => ((rotation % 360) + 360) % 360;

interface CoverCropDialogBodyProps {
  readonly imageSrc: string;
  readonly fileName: string;
  readonly aspect: number;
  readonly cropShape: 'rect' | 'round';
  readonly title: string;
  readonly processing: boolean;
  readonly onProcessingChange: (processing: boolean) => void;
  readonly onConfirm: (file: File) => void;
  readonly onCancel: () => void;
}

const CoverCropDialogBody = ({
  imageSrc,
  fileName,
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
  const [rotation, setRotation] = useState(0);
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
      const croppedFile = await cropImageToWebpFile(
        imageSrc,
        croppedAreaPixels,
        fileName,
        rotation,
      );
      onProcessingChange(false);
      onConfirm(croppedFile);
    } catch (error: unknown) {
      onProcessingChange(false);
      toast.danger(error instanceof Error ? error.message : '图片裁剪失败，请重试');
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
              onRotationChange={setRotation}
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
  fileName,
  aspect = TAG_COVER_ASPECT_RATIO,
  cropShape = 'rect',
  title = '裁剪图片',
  onConfirm,
  onCancel,
}: CoverCropDialogProps) => {
  const [processing, setProcessing] = useState(false);
  const effectiveOpen = open && imageSrc !== null;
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
          {imageSrc !== null ? (
            <CoverCropDialogBody
              key={`${openSession}-${imageSrc}`}
              aspect={aspect}
              cropShape={cropShape}
              fileName={fileName}
              imageSrc={imageSrc}
              processing={processing}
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
