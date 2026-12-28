import type { PublicWorkRandomOutput } from '@moelian/contracts/public';

import { resolveChapterReadPath, resolveWorkDetailPath } from './workRoutes';

export const LUCKY_PICK_EXCLUDE_LIMIT = 50;

/** 维护最近 50 条随机抽书防重窗口；回退命中历史作品时重置为当前作品开启新一轮。 */
export const recordLuckyPickHistory = (
  history: ReadonlyArray<number>,
  pickedWorkId: number,
): Array<number> => {
  if (history.includes(pickedWorkId)) {
    return [pickedWorkId];
  }
  const next = [...history, pickedWorkId];
  return next.length > LUCKY_PICK_EXCLUDE_LIMIT
    ? next.slice(next.length - LUCKY_PICK_EXCLUDE_LIMIT)
    : next;
};

/** 有首章直达首章阅读器，否则回落作品详情页。 */
export const resolveLuckyPickReadPath = (pick: PublicWorkRandomOutput): string =>
  resolveChapterReadPath(pick.work.contentType, pick.firstChapterId, pick.work.id);

export const resolveLuckyPickDetailPath = (pick: PublicWorkRandomOutput): string =>
  resolveWorkDetailPath(pick.work.contentType, pick.work.id);
