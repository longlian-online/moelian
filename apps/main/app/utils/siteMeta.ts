export const siteMeta = {
  name: 'moelian',
  description: 'moelian，专注百合漫画与小说阅读，陪你在一页页故事里研究一辈子女女关系。',
  foundedYear: 2025,
} as const;

export const formatCopyrightYearRange = (
  currentYear: number,
  foundedYear: number = siteMeta.foundedYear,
): string => (currentYear > foundedYear ? `${foundedYear}-${currentYear}` : `${foundedYear}`);

export const SEO_ROBOTS = {
  index: 'index, follow, max-image-preview:large',
  noindex: 'noindex, follow',
} as const;
