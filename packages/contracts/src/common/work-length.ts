/** 作品篇幅自动归类体量阈值单一真源（漫画按已发布累计页数，小说按已发布累计字数）。 */
export const WORK_LENGTH_THRESHOLDS = {
  manga: {
    mediumMinPages: 100,
    longMinPages: 500,
  },
  novel: {
    mediumMinWords: 30_000,
    longMinWords: 120_000,
  },
} as const;
