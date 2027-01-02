#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1ece85a097d07eb9f922fed6e7e263fe38593ee9d3a6ae16cf3504abb8b71b33/contract';
import endContract from '../../snapshots/1ece85a097d07eb9f922fed6e7e263fe38593ee9d3a6ae16cf3504abb8b71b33/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
  sql,
} from '@prisma/orm-postgres/migration';

const ANALYTICS_EVENT_PARTITIONS: ReadonlyArray<readonly [string, string, string]> = [
  ['AnalyticsEvent_202611', '2026-11-01 00:00:00+08:00', '2026-12-01 00:00:00+08:00'],
  ['AnalyticsEvent_202612', '2026-12-01 00:00:00+08:00', '2027-01-01 00:00:00+08:00'],
  ['AnalyticsEvent_202701', '2027-01-01 00:00:00+08:00', '2027-02-01 00:00:00+08:00'],
  ['AnalyticsEvent_202702', '2027-02-01 00:00:00+08:00', '2027-03-01 00:00:00+08:00'],
  ['AnalyticsEvent_202703', '2027-03-01 00:00:00+08:00', '2027-04-01 00:00:00+08:00'],
  ['AnalyticsEvent_202704', '2027-04-01 00:00:00+08:00', '2027-05-01 00:00:00+08:00'],
  ['AnalyticsEvent_202705', '2027-05-01 00:00:00+08:00', '2027-06-01 00:00:00+08:00'],
  ['AnalyticsEvent_202706', '2027-06-01 00:00:00+08:00', '2027-07-01 00:00:00+08:00'],
  ['AnalyticsEvent_202707', '2027-07-01 00:00:00+08:00', '2027-08-01 00:00:00+08:00'],
  ['AnalyticsEvent_202708', '2027-08-01 00:00:00+08:00', '2027-09-01 00:00:00+08:00'],
  ['AnalyticsEvent_202709', '2027-09-01 00:00:00+08:00', '2027-10-01 00:00:00+08:00'],
  ['AnalyticsEvent_202710', '2027-10-01 00:00:00+08:00', '2027-11-01 00:00:00+08:00'],
  ['AnalyticsEvent_202711', '2027-11-01 00:00:00+08:00', '2027-12-01 00:00:00+08:00'],
  ['AnalyticsEvent_202712', '2027-12-01 00:00:00+08:00', '2028-01-01 00:00:00+08:00'],
];

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'AccountStatus',
        members: ['Active', 'Disabled'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'AnalyticsGranularity',
        members: ['Hour', 'Day', 'Week'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'ContentType',
        members: ['Manga', 'Novel'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'LengthType',
        members: ['Short', 'Medium', 'Long'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'PublishStatus',
        members: ['Draft', 'Published'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'ReaderClassificationScene',
        members: ['FirstChapter', 'SerialLatestChapter', 'CompletedLastChapter'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'RecommendationExclusionReason',
        members: ['Dismissed', 'Completed', 'Bookshelf'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'ResourceStatus',
        members: ['Pending', 'Active', 'Deprecated'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'ResourceType',
        members: ['Avatar', 'Cover', 'ExtractManga', 'ExtractNovel'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'SerialStatus',
        members: ['Serializing', 'Completed'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'TagKind',
        members: ['Genre', 'Ending'],
      }),
      this.createTable({
        schema: 'public',
        table: 'Admin',
        columns: [
          col('avatar_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('deleted_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('nickname', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('password', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', '"AccountStatus"', {
            notNull: true,
            default: lit('Active'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'AccountStatus' } },
          }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('username', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'Admin_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'AdminRefreshSession',
        columns: [
          col('admin_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('expires_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('family_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('ip_address', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('replaced_by_id', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
          col('revoked_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('token_hash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('user_agent', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'AdminRefreshSession_pkey' })],
      }),
      rawSql({
        id: 'table.AnalyticsEvent',
        label: 'Create partitioned table "AnalyticsEvent" with 15 baseline partitions',
        summary: 'Creates range-partitioned AnalyticsEvent parent table and baseline monthly/default partitions',
        operationClass: 'additive',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'AnalyticsEvent' },
        },
        precheck: [
          {
            description: 'ensure table "AnalyticsEvent" does not exist',
            sql: 'SELECT (to_regclass($1)) IS NULL AS "result"',
            params: ['"public"."AnalyticsEvent"'],
            expectation: { expects: 'absent', object: 'table "AnalyticsEvent"' },
          },
        ],
        execute: [
          {
            description: 'create partitioned table "AnalyticsEvent"',
            sql: `CREATE TABLE "public"."AnalyticsEvent" (
  "chapter_id" int4,
  "event_id" uuid NOT NULL,
  "event_type" text NOT NULL,
  "id" BIGSERIAL NOT NULL,
  "properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "reading_attempt_id" uuid,
  "reading_session_id" uuid,
  "received_at" timestamptz(3) NOT NULL,
  "work_id" int4,
  CONSTRAINT "AnalyticsEvent_pkey" PRIMARY KEY ("id", "received_at")
) PARTITION BY RANGE ("received_at")`,
            params: [],
          },
          ...ANALYTICS_EVENT_PARTITIONS.map(([name, from, to]) => ({
            description: `create partition "${name}"`,
            sql: `CREATE TABLE "public"."${name}" PARTITION OF "public"."AnalyticsEvent" FOR VALUES FROM ('${from}') TO ('${to}')`,
            params: [],
          })),
          {
            description: 'create default partition "AnalyticsEvent_default"',
            sql: 'CREATE TABLE "public"."AnalyticsEvent_default" PARTITION OF "public"."AnalyticsEvent" DEFAULT',
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'verify partitioned table "AnalyticsEvent" and default partition exist',
            sql: `SELECT (EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass($1) AND c.relkind = 'p') AND to_regclass($2) IS NOT NULL) AS "result"`,
            params: ['"public"."AnalyticsEvent"', '"public"."AnalyticsEvent_default"'],
            expectation: { expects: 'present', object: 'partitioned table "AnalyticsEvent"' },
          },
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'AnalyticsKeywordMetric',
        columns: [
          col('bucket_start', 'timestamptz(0)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 0 } },
          }),
          col('display_keyword', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('granularity', '"AnalyticsGranularity"', {
            notNull: true,
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'AnalyticsGranularity' } },
          }),
          col('norm_keyword', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('search_count', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['granularity', 'bucket_start', 'norm_keyword'], {
            name: 'AnalyticsKeywordMetric_pkey',
          }),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'AnalyticsWorkMetric',
        columns: [
          col('bucket_start', 'timestamptz(0)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 0 } },
          }),
          col('chapter_completions', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('chapter_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('chapter_views', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('completed_attempts', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('detail_views', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('granularity', '"AnalyticsGranularity"', {
            notNull: true,
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'AnalyticsGranularity' } },
          }),
          col('quote_clicks', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('reading_attempts', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('share_clicks', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('work_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['granularity', 'bucket_start', 'work_id', 'chapter_id'], {
            name: 'AnalyticsWorkMetric_pkey',
          }),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'AppConfig',
        columns: [
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('note', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('operator_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('value', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('version', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
        ],
        constraints: [primaryKey(['id'], { name: 'AppConfig_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'Chapter',
        columns: [
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('deleted_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('page_count', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('product_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('published_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('sort_order', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('status', '"PublishStatus"', {
            notNull: true,
            default: lit('Draft'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'PublishStatus' } },
          }),
          col('title', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('uploader_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('word_count', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('work_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'Chapter_pkey' }),
          checkExpression(
            'Chapter_counts_non_negative_check',
            sql`(((page_count IS NULL) OR (page_count >= 0)) AND ((word_count IS NULL) OR (word_count >= 0)))`,
          ),
          checkExpression(
            'Chapter_published_requires_product_check',
            sql`((deleted_at IS NOT NULL) OR (status = 'Draft'::"PublishStatus") OR (product_id IS NOT NULL))`,
          ),
          checkExpression('Chapter_sort_order_positive_check', sql`(sort_order > 0)`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Feedback',
        columns: [
          col('contact', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('content', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'Feedback_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'MangaResourceMeta',
        columns: [
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('pages_meta', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('resource_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['resource_id'], { name: 'MangaResourceMeta_pkey' }),
          checkExpression(
            'MangaResourceMeta_pages_meta_object_check',
            sql`(jsonb_typeof(pages_meta) = 'object'::text)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'ReaderClassificationSubmission',
        columns: [
          col('chapter_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('ending_tag_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('request_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('scene', '"ReaderClassificationScene"', {
            notNull: true,
            codecRef: {
              codecId: 'pg/enum@1',
              typeParams: { typeName: 'ReaderClassificationScene' },
            },
          }),
          col('work_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'ReaderClassificationSubmission_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'ReaderClassificationSubmissionTag',
        columns: [
          col('submission_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('tag_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['submission_id', 'tag_id'], {
            name: 'ReaderClassificationSubmissionTag_pkey',
          }),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'RecommendationExclusion',
        columns: [
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('reason', '"RecommendationExclusionReason"', {
            notNull: true,
            default: lit('Dismissed'),
            codecRef: {
              codecId: 'pg/enum@1',
              typeParams: { typeName: 'RecommendationExclusionReason' },
            },
          }),
          col('subject_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('work_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'RecommendationExclusion_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'RecommendationHourlyMetric',
        columns: [
          col('bucket_hour', 'timestamptz(0)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 0 } },
          }),
          col('chapter_completions', 'int8', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/int8@1' },
          }),
          col('chapter_views', 'int8', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/int8@1' },
          }),
          col('clicks', 'int8', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/int8@1' },
          }),
          col('content_type', 'character varying(16)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
          }),
          col('impressions', 'int8', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/int8@1' },
          }),
          col('position_bucket', 'character varying(16)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
          }),
          col('recall_source', 'character varying(32)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 32 } },
          }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['bucket_hour', 'content_type', 'recall_source', 'position_bucket'], {
            name: 'RecommendationHourlyMetric_pkey',
          }),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Resource',
        columns: [
          col('cleanup_claimed_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('creator_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('size', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('status', '"ResourceStatus"', {
            notNull: true,
            default: lit('Pending'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'ResourceStatus' } },
          }),
          col('type', '"ResourceType"', {
            notNull: true,
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'ResourceType' } },
          }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'Resource_pkey' }),
          checkExpression('Resource_size_non_negative_check', sql`(size >= 0)`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Tag',
        columns: [
          col('cover_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('deleted_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('kind', '"TagKind"', {
            notNull: true,
            default: lit('Genre'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'TagKind' } },
          }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'], { name: 'Tag_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'User',
        columns: [
          col('avatar_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('deleted_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('email', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('email_verified_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('nickname', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('password_hash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', '"AccountStatus"', {
            notNull: true,
            default: lit('Active'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'AccountStatus' } },
          }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'User_pkey' }),
          checkExpression('User_email_normalized', sql`(email = lower(email))`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'UserReadingHistory',
        columns: [
          col('chapter_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('last_read_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('manga_page_index', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('manga_total_pages', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('novel_anchor_index', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('novel_offset_ratio', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('novel_percentage', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('work_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['user_id', 'work_id'], { name: 'UserReadingHistory_pkey' }),
          checkExpression(
            'UserReadingHistory_manga_pages_non_negative_check',
            sql`(((manga_page_index IS NULL) OR (manga_page_index >= 0)) AND ((manga_total_pages IS NULL) OR (manga_total_pages >= 0)))`,
          ),
          checkExpression(
            'UserReadingHistory_novel_position_range_check',
            sql`(((novel_percentage IS NULL) OR ((novel_percentage >= (0)::double precision) AND (novel_percentage <= (1)::double precision))) AND ((novel_anchor_index IS NULL) OR (novel_anchor_index >= 0)) AND ((novel_offset_ratio IS NULL) OR ((novel_offset_ratio >= (0)::double precision) AND (novel_offset_ratio <= (1)::double precision))))`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'UserSession',
        columns: [
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('expires_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('ip_address', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('revoked_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('token_hash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('user_agent', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'UserSession_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'UserShelfItem',
        columns: [
          col('saved_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('work_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['user_id', 'work_id'], { name: 'UserShelfItem_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'Work',
        columns: [
          col('author', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('content_type', '"ContentType"', {
            notNull: true,
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'ContentType' } },
          }),
          col('cover_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('creator_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('deleted_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('description', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('group', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('last_chapter_published_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('length_type', '"LengthType"', {
            notNull: true,
            default: lit('Short'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'LengthType' } },
          }),
          col('published_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('search_author_compact', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('search_group_compact', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('search_title_compact', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('serial_status', '"SerialStatus"', {
            notNull: true,
            default: lit('Serializing'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'SerialStatus' } },
          }),
          col('status', '"PublishStatus"', {
            notNull: true,
            default: lit('Draft'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'PublishStatus' } },
          }),
          col('title', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'], { name: 'Work_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'WorkHourlyMetric',
        columns: [
          col('chapter_completions', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('chapter_views', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('detail_views', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('stat_hour', 'timestamptz(0)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 0 } },
          }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('work_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['stat_hour', 'work_id'], { name: 'WorkHourlyMetric_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'WorkTag',
        columns: [
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('tag_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('work_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['work_id', 'tag_id'], { name: 'WorkTag_pkey' })],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Admin',
        index: 'Admin_avatar_id_key',
        columns: ['avatar_id'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Admin',
        index: 'Admin_deleted_at_status_idx',
        columns: ['deleted_at', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Admin',
        index: 'Admin_username_active_key',
        columns: ['username'],
        extras: { where: sql`(deleted_at IS NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'AdminRefreshSession',
        index: 'AdminRefreshSession_admin_id_revoked_at_idx',
        columns: ['admin_id', 'revoked_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AdminRefreshSession',
        index: 'AdminRefreshSession_expires_at_idx',
        columns: ['expires_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AdminRefreshSession',
        index: 'AdminRefreshSession_family_id_idx',
        columns: ['family_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AdminRefreshSession',
        index: 'AdminRefreshSession_token_hash_key',
        columns: ['token_hash'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsEvent',
        index: 'AnalyticsEvent_chapter_id_event_type_idx',
        columns: ['chapter_id', 'event_type'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsEvent',
        index: 'AnalyticsEvent_event_id_idx',
        columns: ['event_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsEvent',
        index: 'AnalyticsEvent_event_type_received_at_idx',
        columns: ['event_type', 'received_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsEvent',
        index: 'AnalyticsEvent_reading_attempt_id_idx',
        columns: ['reading_attempt_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsEvent',
        index: 'AnalyticsEvent_reading_session_id_idx',
        columns: ['reading_session_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsEvent',
        index: 'AnalyticsEvent_received_at_idx',
        columns: ['received_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsEvent',
        index: 'AnalyticsEvent_work_id_event_type_idx',
        columns: ['work_id', 'event_type'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsEvent',
        index: 'AnalyticsEvent_work_id_received_at_idx',
        columns: ['work_id', 'received_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsWorkMetric',
        index: 'AnalyticsWorkMetric_granularity_chapter_id_bucket_start_idx',
        columns: ['granularity', 'chapter_id', 'bucket_start'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnalyticsWorkMetric',
        index: 'AnalyticsWorkMetric_granularity_work_id_bucket_start_idx',
        columns: ['granularity', 'work_id', 'bucket_start'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AppConfig',
        index: 'AppConfig_key_version_idx',
        columns: ['key', { name: 'version', direction: 'desc' }],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AppConfig',
        index: 'AppConfig_key_version_key',
        columns: ['key', 'version'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Chapter',
        index: 'Chapter_product_id_key',
        columns: ['product_id'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Chapter',
        index: 'Chapter_status_deleted_at_published_at_idx',
        columns: ['status', 'deleted_at', { name: 'published_at', direction: 'desc' }],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Chapter',
        index: 'Chapter_uploader_id_idx',
        columns: ['uploader_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Chapter',
        index: 'Chapter_work_id_deleted_at_published_at_idx',
        columns: ['work_id', 'deleted_at', { name: 'published_at', direction: 'desc' }],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Chapter',
        index: 'Chapter_work_id_deleted_at_status_sort_order_id_idx',
        columns: ['work_id', 'deleted_at', 'status', 'sort_order', 'id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Chapter',
        index: 'Chapter_work_id_title_active_key',
        columns: ['work_id', 'title'],
        extras: { where: sql`(deleted_at IS NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Feedback',
        index: 'Feedback_created_at_idx',
        columns: [{ name: 'created_at', direction: 'desc' }],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ReaderClassificationSubmission',
        index: 'ReaderClassificationSubmission_chapter_id_idx',
        columns: ['chapter_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ReaderClassificationSubmission',
        index: 'ReaderClassificationSubmission_ending_tag_id_idx',
        columns: ['ending_tag_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ReaderClassificationSubmission',
        index: 'ReaderClassificationSubmission_request_id_key',
        columns: ['request_id'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'ReaderClassificationSubmission',
        index: 'ReaderClassificationSubmission_work_id_scene_idx',
        columns: ['work_id', 'scene'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ReaderClassificationSubmissionTag',
        index: 'ReaderClassificationSubmissionTag_tag_id_idx',
        columns: ['tag_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'RecommendationExclusion',
        index: 'RecommendationExclusion_subject_key_idx',
        columns: ['subject_key'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'RecommendationExclusion',
        index: 'RecommendationExclusion_subject_key_work_id_key',
        columns: ['subject_key', 'work_id'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'RecommendationExclusion',
        index: 'RecommendationExclusion_work_id_reason_idx',
        columns: ['work_id', 'reason'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'RecommendationHourlyMetric',
        index: 'RecommendationHourlyMetric_content_type_bucket_hour_idx',
        columns: ['content_type', 'bucket_hour'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Resource',
        index: 'Resource_creator_id_idx',
        columns: ['creator_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Resource',
        index: 'Resource_key_key',
        columns: ['key'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Resource',
        index: 'Resource_status_updated_at_idx',
        columns: ['status', 'updated_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Tag',
        index: 'Tag_cover_id_key',
        columns: ['cover_id'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Tag',
        index: 'Tag_deleted_at_kind_idx',
        columns: ['deleted_at', 'kind'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Tag',
        index: 'Tag_name_active_key',
        expression: sql`lower(name)`,
        extras: { where: sql`(deleted_at IS NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'User',
        index: 'User_avatar_id_key',
        columns: ['avatar_id'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'User',
        index: 'User_deleted_at_status_idx',
        columns: ['deleted_at', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'User',
        index: 'User_email_active_key',
        columns: ['email'],
        extras: { where: sql`(deleted_at IS NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserReadingHistory',
        index: 'UserReadingHistory_chapter_id_idx',
        columns: ['chapter_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserReadingHistory',
        index: 'UserReadingHistory_user_id_last_read_at_work_id_idx',
        columns: [
          'user_id',
          { name: 'last_read_at', direction: 'desc' },
          { name: 'work_id', direction: 'desc' },
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserReadingHistory',
        index: 'UserReadingHistory_work_id_idx',
        columns: ['work_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserSession',
        index: 'UserSession_expires_at_idx',
        columns: ['expires_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserSession',
        index: 'UserSession_revoked_at_idx',
        columns: ['revoked_at'],
        extras: { where: sql`(revoked_at IS NOT NULL)` },
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserSession',
        index: 'UserSession_token_hash_key',
        columns: ['token_hash'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserSession',
        index: 'UserSession_user_id_revoked_at_idx',
        columns: ['user_id', 'revoked_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserShelfItem',
        index: 'UserShelfItem_saved_at_work_id_idx',
        columns: ['saved_at', 'work_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserShelfItem',
        index: 'UserShelfItem_user_id_saved_at_work_id_idx',
        columns: [
          'user_id',
          { name: 'saved_at', direction: 'desc' },
          { name: 'work_id', direction: 'desc' },
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserShelfItem',
        index: 'UserShelfItem_work_id_idx',
        columns: ['work_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Work',
        index: 'Work_content_type_status_deleted_at_created_at_idx',
        columns: [
          'content_type',
          'status',
          'deleted_at',
          { name: 'created_at', direction: 'desc' },
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Work',
        index: 'Work_content_type_status_deleted_at_last_chapter_published__idx',
        columns: [
          'content_type',
          'status',
          'deleted_at',
          { name: 'last_chapter_published_at', direction: 'desc' },
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Work',
        index: 'Work_content_type_status_published_at_active_idx',
        columns: [
          'content_type',
          'status',
          { name: 'published_at', direction: 'desc', nulls: 'last' },
          { name: 'id', direction: 'desc' },
        ],
        extras: { where: sql`(deleted_at IS NULL)` },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Work',
        index: 'Work_cover_id_key',
        columns: ['cover_id'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Work',
        index: 'Work_creator_id_idx',
        columns: ['creator_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Work',
        index: 'Work_deleted_at_status_content_type_serial_status_length_ty_idx',
        columns: ['deleted_at', 'status', 'content_type', 'serial_status', 'length_type'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Work',
        index: 'Work_status_deleted_at_content_type_id_idx',
        columns: ['status', 'deleted_at', 'content_type', { name: 'id', direction: 'desc' }],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Work',
        index: 'Work_title_active_key',
        columns: ['title'],
        extras: { where: sql`(deleted_at IS NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'WorkTag',
        index: 'WorkTag_tag_id_idx',
        columns: ['tag_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Admin',
        foreignKey: {
          name: 'Admin_avatar_id_fkey',
          columns: ['avatar_id'],
          references: { schema: 'public', table: 'Resource', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AdminRefreshSession',
        foreignKey: {
          name: 'AdminRefreshSession_admin_id_fkey',
          columns: ['admin_id'],
          references: { schema: 'public', table: 'Admin', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AppConfig',
        foreignKey: {
          name: 'AppConfig_operator_id_fkey',
          columns: ['operator_id'],
          references: { schema: 'public', table: 'Admin', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Chapter',
        foreignKey: {
          name: 'Chapter_product_id_fkey',
          columns: ['product_id'],
          references: { schema: 'public', table: 'Resource', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Chapter',
        foreignKey: {
          name: 'Chapter_uploader_id_fkey',
          columns: ['uploader_id'],
          references: { schema: 'public', table: 'Admin', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Chapter',
        foreignKey: {
          name: 'Chapter_work_id_fkey',
          columns: ['work_id'],
          references: { schema: 'public', table: 'Work', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'MangaResourceMeta',
        foreignKey: {
          name: 'MangaResourceMeta_resource_id_fkey',
          columns: ['resource_id'],
          references: { schema: 'public', table: 'Resource', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ReaderClassificationSubmission',
        foreignKey: {
          name: 'ReaderClassificationSubmission_chapter_id_fkey',
          columns: ['chapter_id'],
          references: { schema: 'public', table: 'Chapter', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ReaderClassificationSubmission',
        foreignKey: {
          name: 'ReaderClassificationSubmission_ending_tag_id_fkey',
          columns: ['ending_tag_id'],
          references: { schema: 'public', table: 'Tag', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ReaderClassificationSubmission',
        foreignKey: {
          name: 'ReaderClassificationSubmission_work_id_fkey',
          columns: ['work_id'],
          references: { schema: 'public', table: 'Work', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ReaderClassificationSubmissionTag',
        foreignKey: {
          name: 'ReaderClassificationSubmissionTag_submission_id_fkey',
          columns: ['submission_id'],
          references: {
            schema: 'public',
            table: 'ReaderClassificationSubmission',
            columns: ['id'],
          },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ReaderClassificationSubmissionTag',
        foreignKey: {
          name: 'ReaderClassificationSubmissionTag_tag_id_fkey',
          columns: ['tag_id'],
          references: { schema: 'public', table: 'Tag', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'RecommendationExclusion',
        foreignKey: {
          name: 'RecommendationExclusion_work_id_fkey',
          columns: ['work_id'],
          references: { schema: 'public', table: 'Work', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Resource',
        foreignKey: {
          name: 'Resource_creator_id_fkey',
          columns: ['creator_id'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Tag',
        foreignKey: {
          name: 'Tag_cover_id_fkey',
          columns: ['cover_id'],
          references: { schema: 'public', table: 'Resource', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'User',
        foreignKey: {
          name: 'User_avatar_id_fkey',
          columns: ['avatar_id'],
          references: { schema: 'public', table: 'Resource', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserReadingHistory',
        foreignKey: {
          name: 'UserReadingHistory_chapter_id_fkey',
          columns: ['chapter_id'],
          references: { schema: 'public', table: 'Chapter', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserReadingHistory',
        foreignKey: {
          name: 'UserReadingHistory_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserReadingHistory',
        foreignKey: {
          name: 'UserReadingHistory_work_id_fkey',
          columns: ['work_id'],
          references: { schema: 'public', table: 'Work', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserSession',
        foreignKey: {
          name: 'UserSession_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserShelfItem',
        foreignKey: {
          name: 'UserShelfItem_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserShelfItem',
        foreignKey: {
          name: 'UserShelfItem_work_id_fkey',
          columns: ['work_id'],
          references: { schema: 'public', table: 'Work', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Work',
        foreignKey: {
          name: 'Work_cover_id_fkey',
          columns: ['cover_id'],
          references: { schema: 'public', table: 'Resource', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Work',
        foreignKey: {
          name: 'Work_creator_id_fkey',
          columns: ['creator_id'],
          references: { schema: 'public', table: 'Admin', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'WorkTag',
        foreignKey: {
          name: 'WorkTag_tag_id_fkey',
          columns: ['tag_id'],
          references: { schema: 'public', table: 'Tag', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'WorkTag',
        foreignKey: {
          name: 'WorkTag_work_id_fkey',
          columns: ['work_id'],
          references: { schema: 'public', table: 'Work', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
