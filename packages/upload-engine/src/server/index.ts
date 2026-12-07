import { UPLOAD_ENGINE_PACKAGE_NAME } from '../core/index.ts';
import type { UploadEngineEntryInfo } from '../core/index.ts';

export const getUploadEngineServerInfo = (): UploadEngineEntryInfo => ({
  packageName: UPLOAD_ENGINE_PACKAGE_NAME,
  entry: 'server',
});
