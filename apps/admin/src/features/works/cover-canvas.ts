import { uploadEngine } from '@/features/upload/engine';
import { generateDefaultCoverFile as generate } from '@moelian/upload-engine/cover';
import type { GenerateDefaultCoverOptions } from '@moelian/upload-engine/cover';

export {
  DEFAULT_COVER_WIDTH,
  DEFAULT_COVER_HEIGHT,
  DEFAULT_COVER_BACKGROUND_URL,
} from '@moelian/upload-engine/cover';
export type { GenerateDefaultCoverOptions } from '@moelian/upload-engine/cover';
export const generateDefaultCoverFile = (options: GenerateDefaultCoverOptions) =>
  generate(options, uploadEngine.prepareAsset);
