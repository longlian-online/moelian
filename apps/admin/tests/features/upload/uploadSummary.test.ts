import { expect, it } from 'vitest';

import { summarizeUpload } from '@/features/upload/kernel/summary';

it('章节进度按文件大小加权，全部成功后才显示完成', () => {
  expect(
    summarizeUpload([
      { size: 100, state: 'Uploaded' },
      { size: 300, state: 'Uploading', progress: 50 },
    ]),
  ).toEqual({ state: 'Uploading', progress: 62 });
  expect(summarizeUpload([{ size: 100, state: 'Uploaded' }])).toEqual({
    state: 'Uploaded',
    progress: 100,
  });
  expect(
    summarizeUpload([
      { size: 100, state: 'Failed' },
      { size: 100, state: 'Uploaded' },
    ]).state,
  ).toBe('Failed');
  expect(summarizeUpload([{ size: 100 }]).state).toBe('Pending');
  expect(summarizeUpload([])).toEqual({ state: 'Pending', progress: 0 });
});
