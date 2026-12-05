import { useEffect } from 'react';

import { selectHasActiveTransfer, useUploadCenterStore } from './upload-center.store';

export const useUploadBeforeUnloadGuard = (): void => {
  const hasActiveTransfer = useUploadCenterStore(selectHasActiveTransfer);

  useEffect(() => {
    if (!hasActiveTransfer) {
      return undefined;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasActiveTransfer]);
};
