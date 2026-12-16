import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { userBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  UserBatchRemoveWorksBodySchema,
  UserHistoryListOutputSchema,
  UserHistoryListQuerySchema,
  UserMergeLocalShelfBodySchema,
  UserMergeLocalShelfOutputSchema,
  UserReadingProgressSummarySchema,
  UserRemovedCountOutputSchema,
  UserShelfAddOutputSchema,
  UserShelfListOutputSchema,
  UserShelfListQuerySchema,
  UserUpsertHistoryBodySchema,
  UserWorkIdParamsSchema,
  UserWorkShelfStateSchema,
} from './shelf-schemas.ts';

const HISTORY_UPSERT_BODY_MAX_BYTES = 2 * 1024;
const BATCH_REMOVE_BODY_MAX_BYTES = 8 * 1024;
const MERGE_LOCAL_BODY_MAX_BYTES = 64 * 1024;

const listShelf = userBase
  .meta(
    openapi({
      method: 'GET',
      path: '/user/shelf',
      inputStructure: 'detailed',
      tags: ['User / Shelf'],
      summary: '分页查询当前读者书架（聚合阅读进度）',
    }),
  )
  .input(z.object({ query: UserShelfListQuerySchema }))
  .output(UserShelfListOutputSchema);

const addToShelf = userBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/user/shelf/{workId}',
      inputStructure: 'detailed',
      tags: ['User / Shelf'],
      summary: '幂等加入书架',
    }),
  )
  .input(z.object({ params: UserWorkIdParamsSchema }))
  .output(UserShelfAddOutputSchema);

const removeFromShelf = userBase
  .meta(
    openapi({
      method: 'DELETE',
      path: '/user/shelf/{workId}',
      inputStructure: 'detailed',
      successStatus: 204,
      tags: ['User / Shelf'],
      summary: '单作品移出书架（保留阅读历史）',
    }),
  )
  .input(z.object({ params: UserWorkIdParamsSchema }))
  .output(z.void());

const batchRemoveShelf = userBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/shelf/batch-remove',
      inputStructure: 'detailed',
      tags: ['User / Shelf'],
      summary: '勾选批量移出书架（保留阅读历史）',
    }),
    bodyLimit({ maxBytes: BATCH_REMOVE_BODY_MAX_BYTES }),
  )
  .input(z.object({ body: UserBatchRemoveWorksBodySchema }))
  .output(UserRemovedCountOutputSchema);

const getWorkState = userBase
  .meta(
    openapi({
      method: 'GET',
      path: '/user/works/{workId}/state',
      inputStructure: 'detailed',
      tags: ['User / Shelf'],
      summary: '获取单作品书架收藏状态与最新阅读进度',
    }),
  )
  .input(z.object({ params: UserWorkIdParamsSchema }))
  .output(UserWorkShelfStateSchema);

const mergeLocal = userBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/shelf/merge',
      inputStructure: 'detailed',
      tags: ['User / Shelf'],
      summary: '游客登录后批量合并本地书架与阅读进度',
    }),
    bodyLimit({ maxBytes: MERGE_LOCAL_BODY_MAX_BYTES }),
  )
  .input(z.object({ body: UserMergeLocalShelfBodySchema }))
  .output(UserMergeLocalShelfOutputSchema);

const listHistory = userBase
  .meta(
    openapi({
      method: 'GET',
      path: '/user/history',
      inputStructure: 'detailed',
      tags: ['User / History'],
      summary: '分页查询当前读者阅读历史',
    }),
  )
  .input(z.object({ query: UserHistoryListQuerySchema }))
  .output(UserHistoryListOutputSchema);

const upsertHistory = userBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/user/history/{workId}',
      inputStructure: 'detailed',
      tags: ['User / History'],
      summary: '上报并更新单作品最新阅读进度',
    }),
    bodyLimit({ maxBytes: HISTORY_UPSERT_BODY_MAX_BYTES }),
  )
  .input(z.object({ params: UserWorkIdParamsSchema, body: UserUpsertHistoryBodySchema }))
  .output(UserReadingProgressSummarySchema);

const batchRemoveHistory = userBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/history/batch-remove',
      inputStructure: 'detailed',
      tags: ['User / History'],
      summary: '勾选批量删除阅读历史（保留书架）',
    }),
    bodyLimit({ maxBytes: BATCH_REMOVE_BODY_MAX_BYTES }),
  )
  .input(z.object({ body: UserBatchRemoveWorksBodySchema }))
  .output(UserRemovedCountOutputSchema);

const clearHistory = userBase
  .meta(
    openapi({
      method: 'DELETE',
      path: '/user/history',
      inputStructure: 'detailed',
      tags: ['User / History'],
      summary: '清空当前读者全部阅读历史（保留书架）',
    }),
  )
  .output(UserRemovedCountOutputSchema);

export const userShelfContract = {
  list: listShelf,
  add: addToShelf,
  remove: removeFromShelf,
  batchRemove: batchRemoveShelf,
  getWorkState,
  mergeLocal,
};

export const userHistoryContract = {
  list: listHistory,
  upsert: upsertHistory,
  batchRemove: batchRemoveHistory,
  clear: clearHistory,
};
