import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  getOrCreateRecommendationVisitorId,
  RECOMMENDATION_VISITOR_ID_STORAGE_KEY,
  resetRecommendationVisitorIdMemoryForTest,
} from '~/lib/recommendations/visitor';

const createMemoryStorage = (initial: Record<string, string> = {}): Storage => {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
};

describe('recommendationVisitor 匿名访客标识管理', () => {
  afterEach(() => {
    resetRecommendationVisitorIdMemoryForTest();
  });

  it('首次生成合法 UUID 并持久化复用', () => {
    const storage = createMemoryStorage();
    const first = getOrCreateRecommendationVisitorId(storage);
    expect(z.uuid().safeParse(first).success).toBe(true);
    expect(storage.getItem(RECOMMENDATION_VISITOR_ID_STORAGE_KEY)).toBe(first);

    const second = getOrCreateRecommendationVisitorId(storage);
    expect(second).toBe(first);
  });

  it('已有合法 UUID 时直接沿用，损坏值则重新生成覆盖', () => {
    const existing = '0195c146-7a2b-7c3d-8e4f-5a6b7c8d9e0f';
    const validStorage = createMemoryStorage({
      [RECOMMENDATION_VISITOR_ID_STORAGE_KEY]: `  ${existing}  `,
    });
    expect(getOrCreateRecommendationVisitorId(validStorage)).toBe(existing);

    resetRecommendationVisitorIdMemoryForTest();
    const brokenStorage = createMemoryStorage({
      [RECOMMENDATION_VISITOR_ID_STORAGE_KEY]: 'not-a-uuid',
    });
    const regenerated = getOrCreateRecommendationVisitorId(brokenStorage);
    expect(regenerated).not.toBe('not-a-uuid');
    expect(z.uuid().safeParse(regenerated).success).toBe(true);
    expect(brokenStorage.getItem(RECOMMENDATION_VISITOR_ID_STORAGE_KEY)).toBe(regenerated);
  });

  it('存储不可用时退回会话内稳定内存 ID', () => {
    const throwingStorage: Storage = {
      length: 0,
      clear() {
        throw new Error('blocked');
      },
      getItem() {
        throw new Error('blocked');
      },
      key() {
        return null;
      },
      removeItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
    };

    const first = getOrCreateRecommendationVisitorId(throwingStorage);
    const second = getOrCreateRecommendationVisitorId(throwingStorage);
    expect(z.uuid().safeParse(first).success).toBe(true);
    expect(second).toBe(first);
  });
});
