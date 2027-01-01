import { adminContract } from './admin/index.ts';
import { authContract } from './auth/index.ts';
import { publicContract } from './public/index.ts';
import { userContract } from './user/index.ts';

export const contract = {
  public: publicContract,
  user: userContract,
  auth: authContract,
  admin: adminContract,
};

export type AppContract = typeof contract;

export * from './admin/index.ts';
export * from './auth/index.ts';
export * from './body-limit.ts';
export * from './common/index.ts';
export * from './errors.ts';
export * from './public/index.ts';
export * from './rate-limit-meta.ts';
export * from './user/index.ts';
