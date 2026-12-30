import { z } from 'zod';

import { PositiveIntIdSchema } from './primitives.ts';

export const FEATURED_MAX_ITEMS = 20;
export const FEATURED_HEADLINE_MAX_LENGTH = 80;
export const FEATURED_NOTE_MAX_LENGTH = 200;

export const FeaturedCuratorSchema = z.object({
  nickname: z.string(),
  avatarUrl: z.string().nullable(),
});
export type FeaturedCurator = z.infer<typeof FeaturedCuratorSchema>;

export const FeaturedSlotInputSchema = z.strictObject({
  workId: PositiveIntIdSchema,
  headline: z
    .string()
    .trim()
    .max(FEATURED_HEADLINE_MAX_LENGTH, `推荐语最多 ${FEATURED_HEADLINE_MAX_LENGTH} 字`)
    .default(''),
  curatorAdminId: PositiveIntIdSchema.nullable().default(null),
});
export type FeaturedSlotInput = z.infer<typeof FeaturedSlotInputSchema>;

export const FeaturedConfigSchema = z.strictObject({
  schemaVersion: z.literal(1),
  items: z
    .array(FeaturedSlotInputSchema)
    .max(FEATURED_MAX_ITEMS, `精选最多配置 ${FEATURED_MAX_ITEMS} 部作品`),
});
export type FeaturedConfig = z.infer<typeof FeaturedConfigSchema>;

export const DEFAULT_FEATURED_CONFIG: FeaturedConfig = {
  schemaVersion: 1,
  items: [],
};
