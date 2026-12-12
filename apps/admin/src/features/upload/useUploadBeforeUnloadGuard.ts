import { useEffect } from 'react';

import { useUploadSnapshot } from './useUploadSnapshot';

export const useUploadBeforeUnloadGuard = (): void => {
  const { hasActiveUploads } = useUploadSnapshot();

  useEffect(() => {
    if (!hasActiveUploads) {
      return undefined;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasActiveUploads]);
};
