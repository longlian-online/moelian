import defaultCover from '~/assets/images/default.webp';
import errorCover from '~/assets/images/error-default.webp';

/** 统一管理作品封面的缺省图与加载失败回退状态，避免首页各卡片重复维护错误集合。 */
export const useWorkCoverFallback = () => {
  const failedCoverIds = ref<Set<number>>(new Set());

  const resolveCoverSrc = (workId: number, coverUrl: string | null | undefined): string => {
    if (failedCoverIds.value.has(workId)) {
      return errorCover;
    }
    const trimmed = coverUrl?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : defaultCover;
  };

  const handleCoverError = (workId: number) => {
    if (failedCoverIds.value.has(workId)) return;
    const next = new Set(failedCoverIds.value);
    next.add(workId);
    failedCoverIds.value = next;
  };

  return {
    resolveCoverSrc,
    handleCoverError,
  };
};
