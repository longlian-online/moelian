import { describe, expect, it } from 'vitest';

import {
  areFeaturedDraftsEqual,
  stateToDraftSlots,
  validateFeaturedDraft,
} from '@/features/featured/featured-form';
import type { FeaturedDraftSlot } from '@/features/featured/featured-form';
import { ContentType, PublishStatus } from '@moelian/contracts/common';

const createSlot = (overrides: Partial<FeaturedDraftSlot> = {}): FeaturedDraftSlot => ({
  workId: 10,
  headline: '强烈安利的一部作品',
  curatorAdminId: 1,
  work: {
    id: 10,
    title: '可爱同盟',
    author: '作者A',
    contentType: ContentType.Manga,
    status: PublishStatus.Published,
    coverUrl: null,
    publishedChapterCount: 3,
  },
  ...overrides,
});

describe('featured-form 精选配置草稿校验与比对', () => {
  it('准确判断精选草稿变更（顺序、文案或推荐人变化均判定为脏）', () => {
    const base = [createSlot({ workId: 1 }), createSlot({ workId: 2 })];
    expect(
      areFeaturedDraftsEqual(base, [createSlot({ workId: 1 }), createSlot({ workId: 2 })]),
    ).toBe(true);
    expect(
      areFeaturedDraftsEqual(base, [createSlot({ workId: 2 }), createSlot({ workId: 1 })]),
    ).toBe(false);
    expect(
      areFeaturedDraftsEqual(base, [
        createSlot({ workId: 1, headline: '新文案' }),
        createSlot({ workId: 2 }),
      ]),
    ).toBe(false);
    expect(
      areFeaturedDraftsEqual(base, [
        createSlot({ workId: 1, curatorAdminId: 2 }),
        createSlot({ workId: 2 }),
      ]),
    ).toBe(false);
  });

  it('拦截未上架作品与已停用推荐人，支持清空保存及留空推荐语/推荐人', () => {
    const activeAdmins = new Set([1, 2]);
    expect(validateFeaturedDraft([], activeAdmins, '清空').ok).toBe(true);

    const draftWorkRes = validateFeaturedDraft(
      [
        createSlot({
          work: {
            id: 10,
            title: '草稿',
            author: '作者',
            contentType: ContentType.Manga,
            status: PublishStatus.Draft,
            coverUrl: null,
            publishedChapterCount: 0,
          },
        }),
      ],
      activeAdmins,
      '',
    );
    expect(draftWorkRes.ok).toBe(false);

    const disabledCuratorRes = validateFeaturedDraft(
      [createSlot({ curatorAdminId: 99 })],
      activeAdmins,
      '',
    );
    expect(disabledCuratorRes.ok).toBe(false);

    const fallbackOnlyRes = validateFeaturedDraft(
      [createSlot({ headline: '   ', curatorAdminId: null })],
      activeAdmins,
      '',
    );
    expect(fallbackOnlyRes).toEqual({
      ok: true,
      body: {
        items: [{ workId: 10, headline: '', curatorAdminId: null }],
        note: '',
      },
    });

    const okRes = validateFeaturedDraft(
      [createSlot({ headline: '  编辑强推  ' })],
      activeAdmins,
      '  备注  ',
    );
    expect(okRes).toEqual({
      ok: true,
      body: {
        items: [{ workId: 10, headline: '编辑强推', curatorAdminId: 1 }],
        note: '备注',
      },
    });
  });

  it('支持从后端状态还原草稿槽位', () => {
    const slots = stateToDraftSlots({
      version: 2,
      updatedAt: '2026-12-28T14:00:00.000Z',
      operatorNickname: '管理员',
      items: [
        {
          workId: 10,
          headline: '编辑精选',
          curatorAdminId: 1,
          curator: { nickname: '管理员', avatarUrl: null },
          work: createSlot().work,
        },
      ],
    });
    expect(slots).toHaveLength(1);
    expect(slots[0]?.workId).toBe(10);
  });
});
