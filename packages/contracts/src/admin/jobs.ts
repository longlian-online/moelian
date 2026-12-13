import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { IsoDateTimeSchema } from '../common/index.ts';

export const AdminJobNameParamsSchema = z.object({
  name: z.string().trim().min(1, '任务名称不能为空').max(100, '任务名称过长'),
});
export type AdminJobNameParams = z.infer<typeof AdminJobNameParamsSchema>;

export const AdminJobSkipReasonSchema = z.enum(['locked', 'lock_error', 'shutting_down']);
export type AdminJobSkipReason = z.infer<typeof AdminJobSkipReasonSchema>;

export const AdminJobResultSummaryValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export const AdminJobResultSummarySchema = z.record(z.string(), AdminJobResultSummaryValueSchema);
export type AdminJobResultSummary = z.infer<typeof AdminJobResultSummarySchema>;

export const AdminJobItemSchema = z.object({
  name: z.string(),
  ttlSec: z.number().int().positive(),
  allowManualTrigger: z.boolean(),
});
export type AdminJobItem = z.infer<typeof AdminJobItemSchema>;

export const AdminJobTriggerBodySchema = z
  .object({
    runAt: IsoDateTimeSchema.optional(),
  })
  .strict();
export type AdminJobTriggerBody = z.infer<typeof AdminJobTriggerBodySchema>;

const AdminJobTriggerBaseSchema = z.object({
  jobName: z.string(),
  runId: z.string(),
  runAt: IsoDateTimeSchema,
  durationMs: z.number().int().nonnegative(),
});

export const AdminJobTriggerOutputSchema = z.discriminatedUnion('status', [
  AdminJobTriggerBaseSchema.extend({
    status: z.literal('completed'),
    result: AdminJobResultSummarySchema,
  }),
  AdminJobTriggerBaseSchema.extend({
    status: z.literal('skipped'),
    reason: AdminJobSkipReasonSchema,
  }),
]);
export type AdminJobTriggerOutput = z.infer<typeof AdminJobTriggerOutputSchema>;

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/jobs',
      inputStructure: 'detailed',
      summary: '查询已注册的定时任务列表',
      tags: ['Admin / Jobs'],
    }),
  )
  .output(z.array(AdminJobItemSchema));

const trigger = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/jobs/{name}/trigger',
      inputStructure: 'detailed',
      summary: '按指定时间手动触发已开放的定时任务',
      tags: ['Admin / Jobs'],
    }),
  )
  .input(
    z.object({
      params: AdminJobNameParamsSchema,
      body: AdminJobTriggerBodySchema.default({}),
    }),
  )
  .output(AdminJobTriggerOutputSchema);

export const adminJobsContract = {
  list,
  trigger,
};
