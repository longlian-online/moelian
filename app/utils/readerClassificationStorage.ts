import type { ReaderClassificationScene } from '~~/generated/prisma/browser';

const STORAGE_KEY = 'moelian:reader-classification:submitted:v1';
const MAX_STORED_ENTRIES = 200;

const getReaderClassificationSubmissionKey = (
  workId: number,
  chapterId: number,
  scene: ReaderClassificationScene,
): string => `${workId}:${chapterId}:${scene}`;

const readSubmittedMap = (storage: Pick<Storage, 'getItem'>): Record<string, number> => {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
};

export const hasSubmittedReaderClassification = (
  workId: number,
  chapterId: number,
  scene: ReaderClassificationScene,
  storage?: Pick<Storage, 'getItem'>,
): boolean => {
  const target = storage ?? (import.meta.client ? window.localStorage : undefined);
  if (!target) return false;
  const key = getReaderClassificationSubmissionKey(workId, chapterId, scene);
  return key in readSubmittedMap(target);
};

export const markReaderClassificationSubmitted = (
  workId: number,
  chapterId: number,
  scene: ReaderClassificationScene,
  now = Date.now(),
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): void => {
  const target = storage ?? (import.meta.client ? window.localStorage : undefined);
  if (!target) return;
  try {
    const map = readSubmittedMap(target);
    map[getReaderClassificationSubmissionKey(workId, chapterId, scene)] = now;
    const entries = Object.entries(map)
      .toSorted((left, right) => right[1] - left[1])
      .slice(0, MAX_STORED_ENTRIES);
    target.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // 无痕模式或存储配额已满时跳过本地持久化，不影响提交成功体验。
  }
};
