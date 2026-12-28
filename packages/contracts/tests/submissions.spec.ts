import { expect, it } from 'vitest';

import { adminSubmissionsContract } from '../src/admin/submissions.ts';
import {
  AdminSubmissionGrantBodySchema,
  AdminSubmissionListQuerySchema,
  AdminSubmissionReviewBodySchema,
  SubmissionCreateBodySchema,
  SubmissionEditBodySchema,
} from '../src/submissions.ts';
import {
  SubmissionUploadCommitBodySchema,
  SubmissionUploadInitBodySchema,
  userSubmissionsContract,
} from '../src/user/submissions.ts';

it('白名单仅允许管理端授权，不再暴露权限申请或审批入口', () => {
  expect(AdminSubmissionGrantBodySchema.safeParse({ enabled: true }).success).toBe(true);
  expect(Object.keys(userSubmissionsContract)).not.toContain('grantAccess');
  expect(Object.keys(userSubmissionsContract)).not.toContain('review');
  expect(Object.keys(userSubmissionsContract)).not.toContain('manage');
  expect(Object.keys(adminSubmissionsContract)).not.toContain('manage');
  expect(AdminSubmissionListQuerySchema.safeParse({ tab: 'access', page: 1 }).success).toBe(false);
  expect(AdminSubmissionListQuerySchema.safeParse({ tab: 'users', page: '2' }).data).toEqual({
    tab: 'users',
    page: 2,
  });
});

it('读者接口拒绝指定其他账号或直接发布', () => {
  const createBody = {
    title: '书名',
    author: '作者',
    description: '简介',
    lengthType: 'Long',
    contentType: 'Novel',
    group: null,
    serialStatus: 'Serializing',
    tagIds: [],
  };
  for (const patch of [
    { userId: 2 },
    { autoPublish: true },
    { status: 'Published' },
    { coverId: 1 },
  ]) {
    expect(SubmissionCreateBodySchema.safeParse({ ...createBody, ...patch }).success).toBe(false);
  }
  const init = {
    title: '第一章',
    files: [{ storageName: 'index.json', size: 20 }],
  };
  expect(SubmissionUploadInitBodySchema.safeParse(init).success).toBe(true);
  expect(SubmissionUploadInitBodySchema.safeParse({ ...init, autoPublish: true }).success).toBe(
    false,
  );
  expect(
    SubmissionUploadCommitBodySchema.safeParse({
      title: '第一章',
      files: [{ storageName: 'index.json', size: 20 }],
      autoPublish: true,
    }).success,
  ).toBe(false);
});

it('修改作品资料复用管理端字段规则，读者不能混入管理端字段', () => {
  const edit = {
    title: ' 书名 ',
    author: ' 作者 ',
    description: ' 简介 ',
    lengthType: 'Long',
    contentType: 'Novel',
    group: null,
    serialStatus: 'Serializing',
    tagIds: [],
  };
  expect(SubmissionEditBodySchema.parse(edit)).toMatchObject({
    title: '书名',
    author: '作者',
    description: '简介',
  });
  for (const patch of [
    { title: '字'.repeat(65) },
    { author: '字'.repeat(33) },
    { description: '字'.repeat(513) },
    { workId: 2 },
    { status: 'Published' },
    { editMetadata: true },
  ]) {
    expect(SubmissionEditBodySchema.safeParse({ ...edit, ...patch }).success).toBe(false);
  }
});

it('退回稿件必须说明原因，通过时可省略原因', () => {
  expect(
    AdminSubmissionReviewBodySchema.safeParse({
      submittedAt: '2026-12-01T00:00:00Z',
      approve: false,
    }).success,
  ).toBe(false);
  expect(
    AdminSubmissionReviewBodySchema.safeParse({
      submittedAt: '2026-12-01T00:00:00Z',
      approve: false,
      reason: '  ',
    }).success,
  ).toBe(false);
  expect(AdminSubmissionReviewBodySchema.safeParse({ approve: true }).success).toBe(false);
  expect(
    AdminSubmissionReviewBodySchema.safeParse({
      approve: true,
      submittedAt: '2026-12-01T00:00:00Z',
    }).success,
  ).toBe(true);
});
