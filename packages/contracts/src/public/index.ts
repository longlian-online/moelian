import { publicAnalyticsContract } from './analytics.ts';
import { publicTagsContract } from './tags.ts';
import { publicWorksContract } from './works.ts';

export const publicContract = {
  analytics: publicAnalyticsContract,
  tags: publicTagsContract,
  works: publicWorksContract,
};

export * from './analytics.ts';
export * from './tags.ts';
export * from './works.ts';
