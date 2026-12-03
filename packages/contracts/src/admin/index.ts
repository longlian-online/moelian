import { adminAnalyticsContract } from './analytics.ts';
import { adminChaptersContract } from './chapters.ts';
import { adminFeedbacksContract } from './feedbacks.ts';
import { adminReaderClassificationsContract } from './reader-classifications.ts';
import { adminResourcesContract } from './resources.ts';
import { adminTagsContract } from './tags.ts';
import { adminUploadBatchesContract } from './upload-batches.ts';
import { adminUsersContract } from './users.ts';
import { adminWorksContract } from './works.ts';

export const adminContract = {
  analytics: adminAnalyticsContract,
  chapters: adminChaptersContract,
  feedbacks: adminFeedbacksContract,
  readerClassifications: adminReaderClassificationsContract,
  resources: adminResourcesContract,
  tags: adminTagsContract,
  uploadBatches: adminUploadBatchesContract,
  users: adminUsersContract,
  works: adminWorksContract,
};

export * from './analytics.ts';
export * from './chapters.ts';
export * from './feedbacks.ts';
export * from './reader-classifications.ts';
export * from './resources.ts';
export * from './tags.ts';
export * from './upload-batches.ts';
export * from './users.ts';
export * from './works.ts';
