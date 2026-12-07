import { adminAdminsContract } from './admins.ts';
import { adminAnalyticsContract } from './analytics.ts';
import { adminChaptersContract } from './chapters.ts';
import { adminFeedbacksContract } from './feedbacks.ts';
import { adminReaderClassificationsContract } from './reader-classifications.ts';
import { adminResourcesContract } from './resources.ts';
import { adminStagingUnitsContract } from './staging-units.ts';
import { adminTagsContract } from './tags.ts';
import { adminUploadBatchesContract } from './upload-batches.ts';
import { adminWorksContract } from './works.ts';

export const adminContract = {
  admins: adminAdminsContract,
  analytics: adminAnalyticsContract,
  chapters: adminChaptersContract,
  feedbacks: adminFeedbacksContract,
  readerClassifications: adminReaderClassificationsContract,
  resources: adminResourcesContract,
  stagingUnits: adminStagingUnitsContract,
  tags: adminTagsContract,
  uploadBatches: adminUploadBatchesContract,
  works: adminWorksContract,
};

export * from './admins.ts';
export * from './analytics.ts';
export * from './chapters.ts';
export * from './feedbacks.ts';
export * from './reader-classifications.ts';
export * from './resources.ts';
export * from './staging-units.ts';
export * from './tags.ts';
export * from './upload-batches.ts';
export * from './works.ts';
