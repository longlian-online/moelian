import { z } from 'zod';

const positiveInteger = z.number().int().min(1).max(2_147_483_647);

export const RateLimitSettings = z.strictObject({
  windowSeconds: positiveInteger,
  maxRequests: positiveInteger,
});

export type RateLimitSettings = z.infer<typeof RateLimitSettings>;

export interface RateLimitPolicyItem {
  scope: string;
  label: string;
  method: string;
  path: string;
  defaults: RateLimitSettings;
  effective: RateLimitSettings;
  customized: boolean;
}
