import { describe, expect, it } from 'vitest';

import {
  hasSubmittedReaderClassification,
  markReaderClassificationSubmitted,
} from '~/utils/readerClassificationStorage';

const createMemoryStorage = () => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
};

describe('readerClassificationStorage', () => {
  it('按作品、章节与采集场景分别记录已提交状态', () => {
    const storage = createMemoryStorage();

    markReaderClassificationSubmitted(1, 10, 'FirstChapter', 1000, storage);
    expect(hasSubmittedReaderClassification(1, 10, 'FirstChapter', storage)).toBe(true);
    // 首章提交不隐藏末章入口
    expect(hasSubmittedReaderClassification(1, 20, 'SerialLatestChapter', storage)).toBe(false);

    // 连载末章提交后，新增新末章或转完结均不被旧状态误拦
    markReaderClassificationSubmitted(1, 20, 'SerialLatestChapter', 2000, storage);
    expect(hasSubmittedReaderClassification(1, 20, 'SerialLatestChapter', storage)).toBe(true);
    expect(hasSubmittedReaderClassification(1, 21, 'SerialLatestChapter', storage)).toBe(false);
    expect(hasSubmittedReaderClassification(1, 20, 'CompletedLastChapter', storage)).toBe(false);
  });

  it('本地存储内容损坏或写入失败时安全回退', () => {
    const brokenStorage = {
      getItem: () => '{broken-json',
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };

    expect(hasSubmittedReaderClassification(1, 10, 'FirstChapter', brokenStorage)).toBe(false);
    expect(() =>
      markReaderClassificationSubmitted(1, 10, 'FirstChapter', 1000, brokenStorage),
    ).not.toThrow();
  });
});
