import type { PublicWorkRandomOutput } from '@moelian/contracts/public';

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
export const resolveLuckyPickReadPath = (pick: PublicWorkRandomOutput): string => {
  const segment = pick.work.contentType === 'Novel' ? 'novel' : 'manga';
  return pick.firstChapterId !== null
    ? `/${segment}/chapter/${pick.firstChapterId}`
    : `/${segment}/${pick.work.id}`;
};

export const resolveLuckyPickDetailPath = (pick: PublicWorkRandomOutput): string => {
  const segment = pick.work.contentType === 'Novel' ? 'novel' : 'manga';
  return `/${segment}/${pick.work.id}`;
};
