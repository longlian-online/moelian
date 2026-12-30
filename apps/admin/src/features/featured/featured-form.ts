import { AdminFeaturedUpdateBodySchema } from '@moelian/contracts/admin';
import type {
  AdminFeaturedStateOutput,
  AdminFeaturedUpdateBody,
  AdminFeaturedWorkSnapshot,
  AdminWorkListItem,
} from '@moelian/contracts/admin';
import { PublishStatus } from '@moelian/contracts/common';

export interface FeaturedDraftSlot {
  readonly workId: number;
  readonly headline: string;
  readonly curatorAdminId: number | null;
  readonly work: AdminFeaturedWorkSnapshot | null;
}

export const stateToDraftSlots = (state: AdminFeaturedStateOutput): Array<FeaturedDraftSlot> =>
  state.items.map((item) => ({
    workId: item.workId,
    headline: item.headline,
    curatorAdminId: item.curatorAdminId,
    work: item.work,
  }));

export const workListItemToSnapshot = (work: AdminWorkListItem): AdminFeaturedWorkSnapshot => ({
  id: work.id,
  title: work.title,
  author: work.author,
  contentType: work.contentType,
  status: work.status,
  coverUrl: work.coverUrl,
  publishedChapterCount: work.publishedChapterCount,
});

export const areFeaturedDraftsEqual = (
  left: ReadonlyArray<FeaturedDraftSlot>,
  right: ReadonlyArray<FeaturedDraftSlot>,
): boolean => {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (!a || !b) return false;
    if (
      a.workId !== b.workId ||
      a.headline.trim() !== b.headline.trim() ||
      a.curatorAdminId !== b.curatorAdminId
    ) {
      return false;
    }
  }
  return true;
};

export const validateFeaturedDraft = (
  slots: ReadonlyArray<FeaturedDraftSlot>,
  activeAdminIds: ReadonlySet<number>,
  note: string,
): { ok: true; body: AdminFeaturedUpdateBody } | { ok: false; message: string } => {
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    if (!slot) continue;
    if (slot.work === null || slot.work.status !== PublishStatus.Published) {
      return {
        ok: false,
        message: `第 ${index + 1} 条精选作品已下架或删除，请先移除后再保存`,
      };
    }
    if (
      slot.curatorAdminId !== null &&
      activeAdminIds.size > 0 &&
      !activeAdminIds.has(slot.curatorAdminId)
    ) {
      return {
        ok: false,
        message: `第 ${index + 1} 条精选的推荐人已禁用，请重新选择在职管理员或清除推荐人`,
      };
    }
  }

  const parsed = AdminFeaturedUpdateBodySchema.safeParse({
    items: slots.map((slot) => ({
      workId: slot.workId,
      headline: slot.headline,
      curatorAdminId: slot.curatorAdminId,
    })),
    note,
  });

  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? '请检查精选配置填写是否完整',
    };
  }

  return { ok: true, body: parsed.data };
};
