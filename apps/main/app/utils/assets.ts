import { activeSiteTheme } from './siteTheme';

export const publicAssets = {
  defaultCover: '/default.webp',
  imageError: '/error-default.webp',
  notFound: '/404-error.webp',
  networkError: '/network-error.webp',
  bookmarkBase: '/bookmarks/base.webp',
  error: '/error.webp',
  shareHands: '/novel-share-yuri-hands.webp',
  logo: activeSiteTheme.logo,
  orangeLogo: activeSiteTheme.orangeLogo,
  qqChatQr: '/community/qq-chat.png',
  qqFeedbackQr: '/community/qq-feedback.svg',
  artworks: Array.from(
    { length: 13 },
    (_, index) => `/bookmarks/art-${String(index + 1).padStart(2, '0')}.webp`,
  ),
} as const;
