import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  MAX_READER_CLASSIFICATION_GENRES,
  MIN_READER_CLASSIFICATION_GENRES,
  PositiveIntIdSchema,
  ReaderClassificationSceneSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import { rateLimit } from '../rate-limit-meta.ts';

export const PublicReaderClassificationSubmitBodySchema = z.strictObject({
  workId: PositiveIntIdSchema,
  chapterId: PositiveIntIdSchema,
  genreTagIds: z
    .array(PositiveIntIdSchema)
    .transform((ids) => [...new Set(ids)])
    .refine(
      (ids) => ids.length >= MIN_READER_CLASSIFICATION_GENRES,
      `请至少选择 ${MIN_READER_CLASSIFICATION_GENRES} 个不同的题材标签`,
    )
    .refine(
      (ids) => ids.length <= MAX_READER_CLASSIFICATION_GENRES,
      `最多只能选择 ${MAX_READER_CLASSIFICATION_GENRES} 个题材标签`,
    ),
  endingTagId: PositiveIntIdSchema.nullable()
    .optional()
    .transform((value) => value ?? null),
  requestId: z.uuid().transform((value) => value.toLowerCase()),
});
export type PublicReaderClassificationSubmitBody = z.output<
  typeof PublicReaderClassificationSubmitBodySchema
>;

export const PublicReaderClassificationSubmitOutputSchema = z.object({
  scene: ReaderClassificationSceneSchema,
});
export type PublicReaderClassificationSubmitOutput = z.infer<
  typeof PublicReaderClassificationSubmitOutputSchema
>;

const submit = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/public/reader-classifications',
      inputStructure: 'detailed',
      summary: '提交读者分类投票',
      tags: ['Public / ReaderClassifications'],
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 5, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({
    REQUEST_ID_CONFLICT: DOMAIN_ERRORS.REQUEST_ID_CONFLICT,
    CLASSIFICATION_TAG_STALE: DOMAIN_ERRORS.CLASSIFICATION_TAG_STALE,
  })
  .input(
    z.object({
      body: PublicReaderClassificationSubmitBodySchema,
    }),
  )
  .output(PublicReaderClassificationSubmitOutputSchema);

export const publicReaderClassificationsContract = {
  submit,
};
