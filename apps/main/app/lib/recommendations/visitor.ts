import { uuidv7 } from 'uuidv7';
import { z } from 'zod';

export const RECOMMENDATION_VISITOR_ID_STORAGE_KEY = 'moelian:rec:visitor-id';

const VisitorIdSchema = z.uuid();

let fallbackSessionVisitorId: string | undefined;

const readStoredVisitorId = (storage: Storage | null | undefined): string | undefined => {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(RECOMMENDATION_VISITOR_ID_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = VisitorIdSchema.safeParse(raw.trim());
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

const writeStoredVisitorId = (storage: Storage | null | undefined, id: string): void => {
  if (!storage) return;
  try {
    storage.setItem(RECOMMENDATION_VISITOR_ID_STORAGE_KEY, id);
  } catch {
    // pass
  }
};

/** 在浏览器端读取或生成持久化匿名推荐访客 ID；SSR 阶段返回 undefined。 */
export const getOrCreateRecommendationVisitorId = (
  storageOverride?: Storage | null,
): string | undefined => {
  if (storageOverride === undefined && import.meta.server) {
    return undefined;
  }

  const storage =
    storageOverride !== undefined
      ? storageOverride
      : typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage
        : null;

  const stored = readStoredVisitorId(storage);
  if (stored) {
    fallbackSessionVisitorId = stored;
    return stored;
  }

  const nextId = fallbackSessionVisitorId ?? uuidv7();
  fallbackSessionVisitorId = nextId;
  writeStoredVisitorId(storage, nextId);
  return nextId;
};

/** 仅用于测试重置内存兜底访客 ID。 */
export const resetRecommendationVisitorIdMemoryForTest = () => {
  fallbackSessionVisitorId = undefined;
};
