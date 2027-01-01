import { adminAdminsContract } from './admins.ts';
import { adminAnalyticsContract } from './analytics.ts';
import { adminChaptersContract } from './chapters.ts';
import { adminFeaturedContract } from './featured.ts';
import { adminFeedbacksContract } from './feedbacks.ts';
import { adminJobsContract } from './jobs.ts';
import { adminRateLimitsContract } from './rate-limits.ts';
import { adminReaderClassificationsContract } from './reader-classifications.ts';
import { adminRecommendationsContract } from './recommendations.ts';
import { adminResourcesContract } from './resources.ts';
import { adminTagsContract } from './tags.ts';
import { adminWorksContract } from './works.ts';

export const adminContract = {
  admins: adminAdminsContract,
  analytics: adminAnalyticsContract,
  chapters: adminChaptersContract,
  featured: adminFeaturedContract,
  feedbacks: adminFeedbacksContract,
  jobs: adminJobsContract,
  rateLimits: adminRateLimitsContract,
  readerClassifications: adminReaderClassificationsContract,
  recommendations: adminRecommendationsContract,
  resources: adminResourcesContract,
  tags: adminTagsContract,
  works: adminWorksContract,
};

export * from './admins.ts';
export * from './analytics.ts';
export * from './chapters.ts';
export * from './featured.ts';
export * from './feedbacks.ts';
export * from './jobs.ts';
export * from './rate-limits.ts';
export * from './reader-classifications.ts';
export * from './recommendations.ts';
export * from './resources.ts';
export * from './tags.ts';
export * from './works.ts';
