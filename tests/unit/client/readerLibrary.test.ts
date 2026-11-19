import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileTemplate, parse } from '@vue/compiler-sfc';
import { expect, test } from 'vitest';
const source = readFileSync(resolve('components/common/ReaderLibrary.vue'), 'utf8');
test('历史/收藏复用木架组件，模板可编译且有加载空错误重试分页确认', () => {
  const { descriptor, errors } = parse(source);
  expect(errors).toEqual([]);
  expect(compileTemplate({ source: descriptor.template!.content, filename: 'ReaderLibrary.vue', id: 'library' }).errors).toEqual([]);
  expect(source).toContain('<BookshelfDisplay');
  for (const text of ['v-if="loading"', '!result.total', 'role="alert"', '重试加载', '<v-pagination', '确认删除', '不是云进度', 'response.code !== 0', 'token === generation']) expect(source).toContain(text);
  expect(readFileSync(resolve('pages/history.vue'), 'utf8')).toContain('kind="history"');
  expect(readFileSync(resolve('pages/favorites.vue'), 'utf8')).toContain('kind="favorites"');
});
test('收藏合并展示且保留各书类型，阅读记录仍分类型展示', () => {
  expect(source).toContain('const favorites = computed(() => worksFor())');
  expect(source).toContain('!contentType || item.work?.type === contentType');
  expect(source).toContain("type: item.work!.type === 'manga' ? 'Manga' : 'Novel'");
  expect(source).toContain(`v-if="kind === 'favorites' && favorites.length" :works="favorites"`);
  expect(source).toContain(`<template v-if="kind === 'history'">`);
});
test('收藏迁移包含唯一索引、隔离索引、外键及所有列持久注释', () => {
  const sql = readFileSync(resolve('prisma/migrations/20261121010000_add_reader_favorites/migration.sql'), 'utf8');
  expect(sql).toContain('CREATE UNIQUE INDEX');
  expect(sql).toContain('ON DELETE CASCADE');
  expect(sql).toContain('COMMENT ON TABLE "ReaderFavorite"');
  for (const column of ['id', 'reader_id', 'work_id', 'created_at']) expect(sql).toContain(`COMMENT ON COLUMN "ReaderFavorite"."${column}"`);
});
