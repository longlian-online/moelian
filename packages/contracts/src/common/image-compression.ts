export const IMAGE_COMPRESSION_PROFILES = {
  workCover: {
    mode: 'contain',
    maxWidth: 556,
    maxHeight: 800,
    webpQuality: 82,
  },
  workDefaultCover: {
    mode: 'contain',
    maxWidth: 278,
    maxHeight: 400,
    webpQuality: 82,
  },
  tagCover: {
    mode: 'contain',
    maxWidth: 800,
    maxHeight: 600,
    webpQuality: 80,
  },
  adminAvatar: {
    mode: 'contain',
    maxWidth: 512,
    maxHeight: 512,
    webpQuality: 80,
  },
  mangaPage: {
    mode: 'manga',
    portraitMaxWidth: 1600,
    landscapeMaxWidth: 2400,
    landscapeMaxHeight: 1600,
    webpQuality: 85,
  },
  novelImage: {
    mode: 'long-edge',
    maxLongEdge: 2048,
    webpQuality: 85,
  },
  userAvatar: {
    mode: 'contain',
    maxWidth: 512,
    maxHeight: 512,
    webpQuality: 80,
  },
} as const;

export type ImageCompressionProfileKey = keyof typeof IMAGE_COMPRESSION_PROFILES;

export type ImageCompressionProfile =
  (typeof IMAGE_COMPRESSION_PROFILES)[ImageCompressionProfileKey];

export type AdminSingleAssetProfileKey = Extract<
  ImageCompressionProfileKey,
  'workCover' | 'workDefaultCover' | 'tagCover' | 'adminAvatar'
>;

export type UploadEngineCompressionProfileKey = Exclude<ImageCompressionProfileKey, 'userAvatar'>;
