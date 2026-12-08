import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  AdminResourceUploadTypeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SINGLE_ASSET_ALLOWED_EXTS,
  UPLOAD_LIMITS,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const ADMIN_RESOURCE_ALLOWED_EXTS = SINGLE_ASSET_ALLOWED_EXTS;
export const ADMIN_RESOURCE_MAX_BYTES = UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES;

export const AdminResourceCreateBodySchema = z.object({
  type: AdminResourceUploadTypeSchema,
  ext: z
    .string()
    .trim()
    .transform((value) => value.toLowerCase())
    .pipe(z.enum(ADMIN_RESOURCE_ALLOWED_EXTS)),
  size: z
    .number()
    .int()
    .positive('文件大小必须大于 0')
    .max(ADMIN_RESOURCE_MAX_BYTES, '图片不能超过 10MB'),
});
export type AdminResourceCreateBody = z.infer<typeof AdminResourceCreateBodySchema>;

export const AdminResourceCreateOutputSchema = z.object({
  id: PositiveIntIdSchema,
  url: z.string().min(1),
});
export type AdminResourceCreateOutput = z.infer<typeof AdminResourceCreateOutputSchema>;

export const AdminResourceIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminResourceIdParams = z.infer<typeof AdminResourceIdParamsSchema>;

export const AdminResourceVerifyOutputSchema = z.object({
  id: PositiveIntIdSchema,
  url: z.string().min(1),
  verified: z.literal(true),
});
export type AdminResourceVerifyOutput = z.infer<typeof AdminResourceVerifyOutputSchema>;

const create = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/resources',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '创建资源记录并获取预签名直传链接',
      tags: ['Admin / Resources'],
    }),
  )
  .input(
    z.object({
      body: AdminResourceCreateBodySchema,
    }),
  )
  .output(AdminResourceCreateOutputSchema);

const verify = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/resources/{id}/verify',
      inputStructure: 'detailed',
      summary: '核验单图资源是否已完成直传',
      tags: ['Admin / Resources'],
    }),
  )
  .errors({
    RESOURCE_NOT_UPLOADED: DOMAIN_ERRORS.RESOURCE_NOT_UPLOADED,
  })
  .input(
    z.object({
      params: AdminResourceIdParamsSchema,
    }),
  )
  .output(AdminResourceVerifyOutputSchema);

export const adminResourcesContract = {
  create,
  verify,
};
