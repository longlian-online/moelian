import { describe, expect, it } from 'vitest';

import {
  mangaTargetName,
  matchResumeFiles,
  naturalFileOrder,
  retryUpload,
  runConcurrent,
  validateImportChapters,
} from '@/features/upload/kernel/import';
import { NOVEL_INDEX_FILENAME, NOVEL_INDEX_MAX_BYTES } from '@moelian/contracts/common';

const image = (name: string, size = 100) => ({ name, size });

describe('章节导入文件清单', () => {
  it('数字按自然顺序排列，目录名参与排序', () => {
    expect(['第10章/2.png', '第2章/10.png', '第2章/2.png'].toSorted(naturalFileOrder)).toEqual([
      '第2章/2.png',
      '第2章/10.png',
      '第10章/2.png',
    ]);
  });

  it('手动排序后的序号能被原阅读器识别', () => {
    expect([0, 1, 9].map(mangaTargetName)).toEqual(['000001.webp', '000002.webp', '000010.webp']);
  });

  it('无效、超限索引与批次内重复标题在创建前拒绝', () => {
    expect(() =>
      validateImportChapters([
        { title: ' 第一章 ', files: [image(NOVEL_INDEX_FILENAME)] },
        { title: '第一章', files: [image(NOVEL_INDEX_FILENAME)] },
      ]),
    ).toThrow('重复');
    expect(() =>
      validateImportChapters([{ title: ' ', files: [image(NOVEL_INDEX_FILENAME)] }]),
    ).toThrow('标题');
    expect(() => validateImportChapters([{ title: '第一章', files: [] }])).toThrow('文件');
    expect(() =>
      validateImportChapters([
        {
          title: '超大索引',
          files: [image(NOVEL_INDEX_FILENAME, NOVEL_INDEX_MAX_BYTES + 1)],
        },
      ]),
    ).toThrow('10MB');
  });

  it('仅有同名但文件内容不同不能恢复', () => {
    const previous = [{ name: 'a.webp', size: 10, hash: 'old' }];
    expect(() => matchResumeFiles(previous, [{ name: 'a.webp', size: 10, hash: 'new' }])).toThrow(
      '不匹配',
    );
    expect(() => matchResumeFiles(previous, [{ name: 'a.webp', size: 11, hash: 'old' }])).toThrow(
      '不匹配',
    );
    expect(matchResumeFiles(previous, [{ name: 'a.webp', size: 10, hash: 'old' }])).toBe(true);
  });
});

describe('上传调度', () => {
  it('失败有限重试后返回成功，不执行更多尝试', async () => {
    let attempts = 0;
    await retryUpload(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error('断网');
        }
      },
      new AbortController().signal,
      3,
      0,
    );
    expect(attempts).toBe(3);
  });

  it('失败次数耗尽向调用者返回错误', async () => {
    let attempts = 0;
    await expect(
      retryUpload(
        async () => {
          attempts += 1;
          throw new Error('断网');
        },
        new AbortController().signal,
        2,
        0,
      ),
    ).rejects.toThrow('断网');
    expect(attempts).toBe(2);
  });

  it('取消后不再尝试', async () => {
    const controller = new AbortController();
    controller.abort();
    let attempts = 0;
    await expect(
      retryUpload(
        async () => {
          attempts += 1;
        },
        controller.signal,
        3,
        0,
      ),
    ).rejects.toThrow(DOMException);
    expect(attempts).toBe(0);
  });

  it('并发限制内每个任务只处理一次', async () => {
    let active = 0;
    let peak = 0;
    const done: Array<number> = [];
    await runConcurrent([1, 2, 3, 4], 2, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => {
        setTimeout(resolve, 2);
      });
      done.push(item);
      active -= 1;
    });
    expect(peak).toBe(2);
    expect(done.toSorted((a, b) => a - b)).toEqual([1, 2, 3, 4]);
  });
});
