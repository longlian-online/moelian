import { publicAnalyticsContract } from './analytics.ts';
import { publicChaptersContract } from './chapters.ts';
import { publicFeedbacksContract } from './feedbacks.ts';
import { publicReaderClassificationsContract } from './reader-classifications.ts';
import { publicSitemapContract } from './sitemap.ts';
import { publicTagsContract } from './tags.ts';
import { publicWorksContract } from './works.ts';

export const publicContract = {
  analytics: publicAnalyticsContract,
  chapters: publicChaptersContract,
  feedbacks: publicFeedbacksContract,
  readerClassifications: publicReaderClassificationsContract,
  sitemap: publicSitemapContract,
  tags: publicTagsContract,
  works: publicWorksContract,
};

export * from './analytics.ts';
export * from './chapters.ts';
export * from './feedbacks.ts';
export * from './reader-classifications.ts';
export * from './sitemap.ts';
export * from './tags.ts';
export * from './works.ts';
