export const IMAGE_COMPRESSION_PROFILES = {
  workCover: {
    mode: 'long-edge',
    maxLongEdge: 4096,
    webpQuality: 90,
  },
  workDefaultCover: {
    mode: 'contain',
    maxWidth: 1112,
    maxHeight: 1600,
    webpQuality: 90,
  },
  tagCover: {
    mode: 'long-edge',
    maxLongEdge: 4096,
    webpQuality: 90,
  },
  adminAvatar: {
    mode: 'long-edge',
    maxLongEdge: 4096,
    webpQuality: 90,
  },
  mangaPage: {
    mode: 'manga',
    portraitMaxWidth: 2000,
    landscapeMaxWidth: 3000,
    landscapeMaxHeight: 2000,
    webpQuality: 86,
  },
  novelImage: {
    mode: 'long-edge',
    maxLongEdge: 4096,
    webpQuality: 90,
  },
  userAvatar: {
    mode: 'fixed',
    width: 512,
    height: 512,
    webpQuality: 86,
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
