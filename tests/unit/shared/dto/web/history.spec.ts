import { expect, test } from 'vitest';
import { HistoryListReq, HistoryViewReq, HistoryWorkParams } from '#shared/dto/web/history';

test('默认分页和全部类型，支持漫画小说及最大100条', () => {
  expect(HistoryListReq.parse({})).toEqual({ page: 1, pageSize: 20, type: 'all' });
  for (const type of ['all', 'manga', 'novel']) {
    expect(HistoryListReq.parse({ page: '2', pageSize: '100', type }).type).toBe(type);
  }
});
test.each([
  { page: '0' }, { page: '-1' }, { page: '1.2' }, { page: ['1'] },
  { pageSize: '101' }, { pageSize: '0' }, { pageSize: 'Infinity' },
  { type: 'Manga' }, { readerId: 7 },
])('拒绝非法分页/筛选及readerId: %j', (input) => {
  expect(HistoryListReq.safeParse(input).success).toBe(false);
});
test.each([0, -1, 1.2, 2147483648, '1', null])('POST workId严格正整数 %s', (workId) => {
  expect(HistoryViewReq.safeParse({ workId }).success).toBe(false);
});
test('仅接收workId；路由ID不接受混入字符', () => {
  expect(HistoryViewReq.parse({ workId: 1 })).toEqual({ workId: 1 });
  expect(HistoryViewReq.safeParse({ workId: 1, readerId: 2 }).success).toBe(false);
  expect(HistoryWorkParams.parse({ workId: '42' })).toEqual({ workId: 42 });
  for (const workId of ['1 OR 1=1', '01', '1x', '2147483648']) {
    expect(HistoryWorkParams.safeParse({ workId }).success).toBe(false);
  }
});
