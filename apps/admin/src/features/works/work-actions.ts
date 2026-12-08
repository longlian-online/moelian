import { toast } from '@heroui/react';
import { safe } from '@orpc/client';

import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { confirm } from '@/stores/confirm.store';
import type { AdminWorkListItem } from '@moelian/contracts/admin';
import { PublishStatus } from '@moelian/contracts/common';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { extractWorkErrorMessage } from './work-display';

const WORK_NO_PUBLISHED_CHAPTERS_CODE: AppErrorCode = 'WORK_NO_PUBLISHED_CHAPTERS';
const WORK_HAS_CHAPTERS_CODE: AppErrorCode = 'WORK_HAS_CHAPTERS';

export const WORK_PUBLISH_GUARD_TOOLTIP = APP_ERRORS.WORK_NO_PUBLISHED_CHAPTERS.message;
export const WORK_MAIN_SITE_DRAFT_TOOLTIP = '上架后可在主站查看';

export type WorkActionTarget = Pick<
  AdminWorkListItem,
  'id' | 'title' | 'status' | 'publishedChapterCount' | 'totalChapterCount'
>;

export interface WorkActionGuards {
  readonly isPublished: boolean;
  readonly isZeroPublished: boolean;
  readonly hasChapters: boolean;
}

export const getWorkActionGuards = (work: WorkActionTarget): WorkActionGuards => {
  const isPublished = work.status === PublishStatus.Published;
  return {
    isPublished,
    isZeroPublished: !isPublished && work.publishedChapterCount === 0,
    hasChapters: work.totalChapterCount > 0,
  };
};

export type ToggleWorkStatusResult =
  | { readonly outcome: 'updated'; readonly nextStatus: PublishStatus }
  | { readonly outcome: 'cancelled' | 'blocked' | 'error' };

export const toggleWorkPublishStatus = async (
  work: WorkActionTarget,
  onPendingChange?: (pending: boolean) => void,
): Promise<ToggleWorkStatusResult> => {
  const nextStatus =
    work.status === PublishStatus.Published ? PublishStatus.Draft : PublishStatus.Published;

  if (nextStatus === PublishStatus.Published && work.publishedChapterCount === 0) {
    toast.warning(WORK_PUBLISH_GUARD_TOOLTIP);
    return { outcome: 'blocked' };
  }

  if (nextStatus === PublishStatus.Draft) {
    const agreed = await confirm({
      title: '下架作品？',
      description: `确认将《${work.title}》转为草稿吗？转为草稿后主站读者将暂时无法访问该作品。`,
      confirmLabel: '确认转为草稿',
      tone: 'warning',
    });
    if (!agreed) {
      return { outcome: 'cancelled' };
    }
  }

  onPendingChange?.(true);
  const { error } = await safe(
    orpcClient.admin.works.updateStatus({
      params: { id: work.id },
      body: { status: nextStatus },
    }),
  );
  onPendingChange?.(false);

  if (error !== null) {
    if (isSessionInvalidatedError(error)) {
      return { outcome: 'error' };
    }
    const code = extractOrpcErrorCode(error);
    if (code === WORK_NO_PUBLISHED_CHAPTERS_CODE) {
      toast.warning(extractWorkErrorMessage(error, WORK_PUBLISH_GUARD_TOOLTIP));
      void queryClient.invalidateQueries({ queryKey: orpc.admin.works.key() });
      return { outcome: 'error' };
    }
    toast.danger(extractWorkErrorMessage(error, '更新作品状态失败，请稍后重试'));
    return { outcome: 'error' };
  }

  void queryClient.invalidateQueries({ queryKey: orpc.admin.works.key() });
  if (nextStatus === PublishStatus.Published) {
    toast.success(`《${work.title}》已点亮上架`);
  } else {
    toast.info(`《${work.title}》已转为草稿`);
  }
  return { outcome: 'updated', nextStatus };
};

export type DeleteWorkResult = 'deleted' | 'cancelled' | 'blocked' | 'error';

export const deleteWorkWithConfirm = async (
  work: WorkActionTarget,
  onPendingChange?: (pending: boolean) => void,
): Promise<DeleteWorkResult> => {
  if (work.totalChapterCount > 0) {
    toast.warning(
      `《${work.title}》当前仍有 ${work.totalChapterCount} 话未删除章节，请先前往章节区清空后再删除`,
    );
    return 'blocked';
  }

  const agreed = await confirm({
    title: '删除作品',
    description: `确认删除《${work.title}》吗？删除后将解除全部标签关联并释放封面资源。`,
    confirmLabel: '确认删除',
    tone: 'danger',
  });
  if (!agreed) {
    return 'cancelled';
  }

  onPendingChange?.(true);
  const { error } = await safe(orpcClient.admin.works.delete({ params: { id: work.id } }));
  onPendingChange?.(false);

  if (error !== null) {
    if (isSessionInvalidatedError(error)) {
      return 'error';
    }
    const code = extractOrpcErrorCode(error);
    if (code === WORK_HAS_CHAPTERS_CODE) {
      toast.warning(extractWorkErrorMessage(error, APP_ERRORS.WORK_HAS_CHAPTERS.message));
      void queryClient.invalidateQueries({ queryKey: orpc.admin.works.key() });
      return 'error';
    }
    toast.danger(extractWorkErrorMessage(error, '删除作品失败，请稍后重试'));
    return 'error';
  }

  // 移除单作详情与分类缓存而非 invalidate 全前缀，避免路由切离前触发已删作品 404 重拉。
  queryClient.removeQueries({
    queryKey: orpc.admin.works.get.key({ input: { params: { id: work.id } } }),
  });
  queryClient.removeQueries({
    queryKey: orpc.admin.readerClassifications.summary.key({
      input: { params: { id: work.id } },
    }),
  });
  void queryClient.invalidateQueries({ queryKey: orpc.admin.works.list.key() });
  void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
  toast.success(`已删除《${work.title}》`);
  return 'deleted';
};
