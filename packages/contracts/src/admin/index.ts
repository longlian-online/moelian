import { adminUsersContract } from './users.ts';
import { adminWorksContract } from './works.ts';

export const adminContract = {
  users: adminUsersContract,
  works: adminWorksContract,
};

export * from './users.ts';
export * from './works.ts';
