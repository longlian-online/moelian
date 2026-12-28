import { publicAnalyticsContract } from './analytics.ts';
import { publicChaptersContract } from './chapters.ts';
import { publicFeaturedContract } from './featured.ts';
import { publicFeedbacksContract } from './feedbacks.ts';
import { publicReaderClassificationsContract } from './reader-classifications.ts';
import { publicRecommendationsContract } from './recommendations.ts';
import { publicSitemapContract } from './sitemap.ts';
import { publicTagsContract } from './tags.ts';
import { publicWorksContract } from './works.ts';

export const publicContract = {
  analytics: publicAnalyticsContract,
  chapters: publicChaptersContract,
  featured: publicFeaturedContract,
  feedbacks: publicFeedbacksContract,
  readerClassifications: publicReaderClassificationsContract,
  recommendations: publicRecommendationsContract,
  sitemap: publicSitemapContract,
  tags: publicTagsContract,
  works: publicWorksContract,
};

export * from './analytics.ts';
export * from './chapters.ts';
export * from './featured.ts';
export * from './feedbacks.ts';
export * from './reader-classifications.ts';
export * from './recommendations.ts';
export * from './sitemap.ts';
export * from './tags.ts';
export * from './works.ts';
