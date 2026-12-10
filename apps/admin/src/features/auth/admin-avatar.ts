const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });

export const resolveAdminAvatarInitial = (nickname: string, username: string): string => {
  const trimmed = nickname.trim();
  for (const { segment } of GRAPHEME_SEGMENTER.segment(trimmed)) {
    return segment.toUpperCase();
  }
  return username.slice(0, 1).toUpperCase() || 'M';
};
