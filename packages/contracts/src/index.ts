import { adminContract } from './admin';
import { authContract } from './auth';
import { publicContract } from './public';

export const contract = {
  public: publicContract,
  auth: authContract,
  admin: adminContract,
};

export type AppContract = typeof contract;

export * from './admin';
export * from './auth';
export * from './common';
export * from './errors';
export * from './public';
