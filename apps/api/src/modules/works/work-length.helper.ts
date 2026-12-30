import { WORK_LENGTH_THRESHOLDS } from '@moelian/contracts/common';
import { ContentType, LengthType } from '@moelian/db';

/** 根据作品类型与已发布章节累计体量（漫画总页数 / 小说总字数）自动判定篇幅分类。 */
export const resolveWorkLengthType = (
  contentType: ContentType,
  publishedTotalVolume: number,
): LengthType => {
  switch (contentType) {
    case ContentType.Manga: {
      if (publishedTotalVolume >= WORK_LENGTH_THRESHOLDS.manga.longMinPages) {
        return LengthType.Long;
      }
      if (publishedTotalVolume >= WORK_LENGTH_THRESHOLDS.manga.mediumMinPages) {
        return LengthType.Medium;
      }
      return LengthType.Short;
    }
    case ContentType.Novel: {
      if (publishedTotalVolume >= WORK_LENGTH_THRESHOLDS.novel.longMinWords) {
        return LengthType.Long;
      }
      if (publishedTotalVolume >= WORK_LENGTH_THRESHOLDS.novel.mediumMinWords) {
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
