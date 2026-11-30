import { adminResourcesContract } from './resources.ts';
import { adminTagsContract } from './tags.ts';
import { adminUsersContract } from './users.ts';
import { adminWorksContract } from './works.ts';

export const adminContract = {
  resources: adminResourcesContract,
  tags: adminTagsContract,
  users: adminUsersContract,
  works: adminWorksContract,
};

export * from './resources.ts';
export * from './tags.ts';
export * from './users.ts';
export * from './works.ts';
