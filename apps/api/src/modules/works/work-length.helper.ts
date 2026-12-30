import { ContentType, LengthType } from '@moelian/db';

const MANGA_LENGTH_THRESHOLDS = {
  mediumMinPages: 100,
  longMinPages: 500,
} as const;

const NOVEL_LENGTH_THRESHOLDS = {
  mediumMinWords: 30_000,
  longMinWords: 120_000,
} as const;

/** 根据作品类型与已发布章节累计体量（漫画总页数 / 小说总字数）自动判定篇幅分类。 */
export const resolveWorkLengthType = (
  contentType: ContentType,
  publishedTotalVolume: number,
): LengthType => {
  switch (contentType) {
    case ContentType.Manga: {
      if (publishedTotalVolume >= MANGA_LENGTH_THRESHOLDS.longMinPages) {
        return LengthType.Long;
      }
      if (publishedTotalVolume >= MANGA_LENGTH_THRESHOLDS.mediumMinPages) {
        return LengthType.Medium;
      }
      return LengthType.Short;
    }
    case ContentType.Novel: {
      if (publishedTotalVolume >= NOVEL_LENGTH_THRESHOLDS.longMinWords) {
        return LengthType.Long;
      }
      if (publishedTotalVolume >= NOVEL_LENGTH_THRESHOLDS.mediumMinWords) {
        return LengthType.Medium;
      }
      return LengthType.Short;
    }
    default: {
      const unreachable: never = contentType;
      return unreachable;
    }
  }
};
