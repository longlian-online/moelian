import { lazy, Suspense } from 'react';

import { useUploadDialogStore } from './upload-dialog.store';

const LazyUploadPreFlightDialog = lazy(() =>
  import('./UploadPreFlightDialog').then((mod) => ({ default: mod.UploadPreFlightDialog })),
);

export const UploadPreFlightDialogSlot = () => {
  const hasOpenedOnce = useUploadDialogStore((state) => state.sessionId > 0);
  if (!hasOpenedOnce) {
    return null;
  }
  return (
    <Suspense fallback={null}>
      <LazyUploadPreFlightDialog />
    </Suspense>
  );
};
