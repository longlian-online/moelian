import { useSyncExternalStore } from 'react';

import type { UploadEngineSnapshot } from '@moelian/upload-engine/client';

import { uploadEngine } from './engine';

export const useUploadSnapshot = (): UploadEngineSnapshot =>
  useSyncExternalStore(uploadEngine.subscribe, uploadEngine.getSnapshot, uploadEngine.getSnapshot);
