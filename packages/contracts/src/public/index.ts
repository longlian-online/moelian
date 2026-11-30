import { publicAnalyticsContract } from './analytics.ts';
import { publicChaptersContract } from './chapters.ts';
import { publicTagsContract } from './tags.ts';
import { publicWorksContract } from './works.ts';

export const publicContract = {
  analytics: publicAnalyticsContract,
  chapters: publicChaptersContract,
  tags: publicTagsContract,
  works: publicWorksContract,
};

export * from './analytics.ts';
export * from './chapters.ts';
export * from './tags.ts';
export * from './works.ts';
