import { adminAdminsContract } from './admins.ts';
import { adminAnalyticsContract } from './analytics.ts';
import { adminChaptersContract } from './chapters.ts';
import { adminFeedbacksContract } from './feedbacks.ts';
import { adminJobsContract } from './jobs.ts';
import { adminReaderClassificationsContract } from './reader-classifications.ts';
import { adminRecommendationsContract } from './recommendations.ts';
import { adminResourcesContract } from './resources.ts';
import { adminSubmissionsContract } from './submissions.ts';
import { adminTagsContract } from './tags.ts';
import { adminWorksContract } from './works.ts';

export * from './submissions.ts';
export const adminContract = {
  submissions: adminSubmissionsContract,
  admins: adminAdminsContract,
  analytics: adminAnalyticsContract,
  chapters: adminChaptersContract,
  feedbacks: adminFeedbacksContract,
  jobs: adminJobsContract,
  readerClassifications: adminReaderClassificationsContract,
  recommendations: adminRecommendationsContract,
  resources: adminResourcesContract,
  tags: adminTagsContract,
  works: adminWorksContract,
};

export * from './admins.ts';
export * from './analytics.ts';
export * from './chapters.ts';
export * from './feedbacks.ts';
export * from './jobs.ts';
export * from './reader-classifications.ts';
export * from './recommendations.ts';
export * from './resources.ts';
export * from './tags.ts';
export * from './works.ts';
