import type { UserProfile } from '@moelian/contracts/user';

const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh', { granularity: 'grapheme' });

export const getAccountAvatarInitial = (
  profile: Pick<UserProfile, 'nickname' | 'username'>,
): string => {
  const display = profile.nickname.trim() || profile.username.trim();
  const firstSegment = GRAPHEME_SEGMENTER.segment(display)[Symbol.iterator]().next().value?.segment;
  return firstSegment ? firstSegment.toUpperCase() : '?';
};
