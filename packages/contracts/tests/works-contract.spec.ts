import { getOpenAPIMeta } from '@orpc/openapi';
import { describe, expect, it } from 'vitest';

import {
  adminContract,
  AdminWorkCreateBodySchema,
  AdminWorkDetailSchema,
  AdminWorkListOutputSchema,
  AdminWorkListQuerySchema,
  AdminWorkPublishAllOutputSchema,
  AdminWorkUpdateBodySchema,
  AdminWorkUpdateCoverBodySchema,
  AdminWorkUpdateStatusBodySchema,
  AdminWorkUpdateTagsBodySchema,
} from '../src/admin';
import {
  AuthChangePasswordBodySchema,
  authContract,
  AuthLoginBodySchema,
  AuthTokenResponseSchema,
  AuthUserSchema,
} from '../src/auth';
import {
  publicContract,
  PublicWorkDetailSchema,
  PublicWorkListOutputSchema,
  PublicWorkListQuerySchema,
  PublicWorkRecommendQuerySchema,
} from '../src/public';

describe('auth contracts', () => {
  it('声明全部 5 个鉴权契约的路由与业务错误', () => {
    expect(getOpenAPIMeta(authContract.login)).toMatchObject({
      method: 'POST',
      path: '/auth/login',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(authContract.refresh)).toMatchObject({
      method: 'POST',
      path: '/auth/refresh',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(authContract.logout)).toMatchObject({
      method: 'POST',
      path: '/auth/logout',
      successStatus: 204,
    });
    expect(getOpenAPIMeta(authContract.me)).toMatchObject({
      method: 'GET',
      path: '/auth/me',
    });
    expect(getOpenAPIMeta(authContract.changePassword)).toMatchObject({
      method: 'PATCH',
      path: '/auth/password',
      successStatus: 204,
    });

    expect(authContract.login['~orpc'].errorMap).toHaveProperty('INVALID_CREDENTIALS');
    expect(authContract.login['~orpc'].errorMap).toHaveProperty('USER_DISABLED');
    expect(authContract.refresh['~orpc'].errorMap).toHaveProperty('USER_DISABLED');
  });

  it('校验登录、用户信息与改密 Schema', () => {
    expect(AuthLoginBodySchema.parse({ username: 'a', password: 'legacy-password' })).toEqual({
      username: 'a',
      password: 'legacy-password',
    });
    expect(AuthLoginBodySchema.safeParse({ username: '', password: '123' }).success).toBe(false);
    expect(
      AuthLoginBodySchema.safeParse({ username: 'a'.repeat(19), password: '123' }).success,
    ).toBe(false);

    const user = AuthUserSchema.parse({
      id: 1,
      username: 'admin_user',
      nickname: '管理员',
      role: 'SuperAdmin',
      avatarUrl: 'https://storage.moelian.longlian.online/Default/Avatar',
    });
    expect(AuthTokenResponseSchema.parse({ accessToken: 'jwt-token', user })).toEqual({
      accessToken: 'jwt-token',
      user,
    });

    expect(AuthChangePasswordBodySchema.parse({ newPassword: 'Abc123456789012345' })).toEqual({
      newPassword: 'Abc123456789012345',
    });
    expect(AuthChangePasswordBodySchema.safeParse({ newPassword: 'weak' }).success).toBe(false);
  });
});

describe('public.works contracts', () => {
  it('声明 3 个公开作品契约的路由元数据', () => {
    expect(getOpenAPIMeta(publicContract.works.list)).toMatchObject({
      method: 'GET',
      path: '/public/works',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.works.get)).toMatchObject({
      method: 'GET',
      path: '/public/works/{id}',
      inputStructure: 'detailed',
    });
    expect(getOpenAPIMeta(publicContract.works.recommend)).toMatchObject({
      method: 'GET',
      path: '/public/works/{id}/recommendations',
      inputStructure: 'detailed',
    });
  });

  it('校验公开列表查询默认值、单值/数组标签与 camelCase 响应结构', () => {
    expect(PublicWorkListQuerySchema.parse({ contentType: 'Manga' })).toEqual({
      page: 1,
      limit: 24,
      contentType: 'Manga',
      sortType: 'UPDATE',
    });
    expect(
      PublicWorkListQuerySchema.parse({
        page: '2',
        limit: '12',
        contentType: 'Novel',
        tags: '校园',
        tagMatchMode: 'ANY',
        sortType: 'PUBLISH',
      }),
    ).toEqual({
      page: 2,
      limit: 12,
      contentType: 'Novel',
      tags: ['校园'],
      tagMatchMode: 'ANY',
      sortType: 'PUBLISH',
    });
    expect(PublicWorkListQuerySchema.safeParse({ contentType: 'Unknown' }).success).toBe(false);

    expect(PublicWorkRecommendQuerySchema.parse({})).toEqual({ limit: 4 });
    expect(PublicWorkRecommendQuerySchema.parse({ limit: '20' })).toEqual({ limit: 20 });
    expect(PublicWorkRecommendQuerySchema.safeParse({ limit: 21 }).success).toBe(false);

    const summary = {
      id: 10,
      title: '测试作品',
      coverUrl: 'https://storage.moelian.longlian.online/cover.webp',
      author: '作者',
      group: null,
      contentType: 'Manga' as const,
      lengthType: 'Short' as const,
      serialStatus: 'Serializing' as const,
      description: '简介',
      tags: ['校园'],
      lastChapterNo: 3,
      chapterUpdatedAt: '2026-11-29T12:00:00.000Z',
    };
    expect(PublicWorkListOutputSchema.parse({ items: [summary], total: 1 })).toEqual({
      items: [summary],
      total: 1,
    });
    expect(
      PublicWorkDetailSchema.parse({
        ...summary,
        lastChapterTitle: '第三话',
        chapters: [{ id: 101, title: '第一话', no: 1 }],
      }).chapters,
    ).toHaveLength(1);
  });
});

describe('admin.works contracts', () => {
  it('声明全部 9 个管理端作品契约的路由、状态码与业务错误', () => {
    expect(getOpenAPIMeta(adminContract.works.list)).toMatchObject({
      method: 'GET',
      path: '/admin/works',
    });
    expect(getOpenAPIMeta(adminContract.works.get)).toMatchObject({
      method: 'GET',
      path: '/admin/works/{id}',
    });
    expect(getOpenAPIMeta(adminContract.works.create)).toMatchObject({
      method: 'POST',
      path: '/admin/works',
      successStatus: 201,
    });
    expect(getOpenAPIMeta(adminContract.works.update)).toMatchObject({
      method: 'PUT',
      path: '/admin/works/{id}',
      successStatus: 204,
    });
    expect(getOpenAPIMeta(adminContract.works.updateCover)).toMatchObject({
      method: 'PATCH',
      path: '/admin/works/{id}/cover',
      successStatus: 204,
    });
    expect(getOpenAPIMeta(adminContract.works.updateStatus)).toMatchObject({
      method: 'PATCH',
      path: '/admin/works/{id}/status',
      successStatus: 204,
    });
    expect(getOpenAPIMeta(adminContract.works.publishAll)).toMatchObject({
      method: 'POST',
      path: '/admin/works/{id}/publish-all',
    });
    expect(getOpenAPIMeta(adminContract.works.updateTags)).toMatchObject({
      method: 'PATCH',
      path: '/admin/works/{id}/tags',
      successStatus: 204,
    });
    expect(getOpenAPIMeta(adminContract.works.delete)).toMatchObject({
      method: 'DELETE',
      path: '/admin/works/{id}',
      successStatus: 204,
    });

    expect(adminContract.works.create['~orpc'].errorMap).toHaveProperty('WORK_TITLE_CONFLICT');
    expect(adminContract.works.update['~orpc'].errorMap).toHaveProperty('WORK_TITLE_CONFLICT');
    expect(adminContract.works.updateTags['~orpc'].errorMap).toHaveProperty('TAG_NOT_FOUND');
    expect(adminContract.works.delete['~orpc'].errorMap).toHaveProperty('WORK_HAS_CHAPTERS');
  });

  it('校验管理端查询、group 空串转 null、camelCase 字段与非法载荷拒绝', () => {
    expect(
      AdminWorkListQuerySchema.parse({
        page: '1',
        limit: '20',
        sortBy: 'contentType',
        sortOrder: 'desc',
        boundToTagId: '5',
        boundToTag: 'true',
      }),
    ).toEqual({
      page: 1,
      limit: 20,
      sortBy: 'contentType',
      sortOrder: 'desc',
      boundToTagId: 5,
      boundToTag: true,
    });
    // 严格拒绝旧 snake_case sortBy 与未声明参数
    expect(AdminWorkListQuerySchema.safeParse({ sortBy: 'content_type' }).success).toBe(false);
    expect(AdminWorkListQuerySchema.safeParse({ unknownParam: '1' }).success).toBe(false);

    expect(
      AdminWorkCreateBodySchema.parse({
        title: '新作品',
        contentType: 'Novel',
        author: '作者A',
        group: '   ',
        description: '作品简介',
        lengthType: 'Long',
      }),
    ).toEqual({
      title: '新作品',
      contentType: 'Novel',
      author: '作者A',
      group: null,
      description: '作品简介',
      lengthType: 'Long',
    });

    expect(
      AdminWorkUpdateBodySchema.parse({
        title: '新作品',
        contentType: 'Novel',
        author: '作者A',
        group: '  某汉化组  ',
        description: '作品简介',
        lengthType: 'Long',
        serialStatus: 'Completed',
      }).group,
    ).toBe('某汉化组');

    expect(AdminWorkUpdateCoverBodySchema.parse({ coverId: 9 })).toEqual({ coverId: 9 });
    expect(AdminWorkUpdateCoverBodySchema.safeParse({ coverId: 0 }).success).toBe(false);
    expect(AdminWorkUpdateStatusBodySchema.parse({ status: 'Enable' })).toEqual({
      status: 'Enable',
    });
    expect(AdminWorkUpdateTagsBodySchema.parse({ tagIds: [1, 2] })).toEqual({ tagIds: [1, 2] });
    expect(AdminWorkUpdateTagsBodySchema.safeParse({ tag_ids: [1, 2] }).success).toBe(false);
    expect(AdminWorkPublishAllOutputSchema.parse({ published: 3, skipped: 1 })).toEqual({
      published: 3,
      skipped: 1,
    });

    const listItem = {
      id: 1,
      bizNo: 'W001',
      title: '作品一',
      author: '作者一',
      group: null,
      contentType: 'Manga' as const,
      lengthType: 'Medium' as const,
      serialStatus: 'Serializing' as const,
      status: 'Enable' as const,
      description: '简介',
      coverUrl: 'https://storage.moelian.longlian.online/cover.webp',
      tags: ['百合'],
      viewCount: 100,
      chapterViewCount: 200,
      createdAt: '2026-11-29T10:00:00.000Z',
    };
    expect(AdminWorkListOutputSchema.parse({ items: [listItem], total: 1 }).total).toBe(1);
    expect(
      AdminWorkDetailSchema.parse({
        ...listItem,
        typeId: 2,
        coverId: 12,
        tagIds: [1, 2],
        updatedAt: '2026-11-29T11:00:00.000Z',
      }).tagIds,
    ).toEqual([1, 2]);
  });
});
