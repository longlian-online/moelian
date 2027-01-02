import type {
  ContentType,
  LengthType,
  ParsedWorkSearchQuery,
  PublicWorkSort,
  SerialStatus,
  TagMatchMode,
} from '@moelian/contracts/common';
import { PublishStatus } from '@moelian/contracts/common';
import type { SqlFragment } from '@moelian/db';
import { EMPTY_SQL, pgIntArrayParam, pgTextArrayParam, sqlFragment, staticDb } from '@moelian/db';

interface PublicWorkSearchOptions {
  parsed: ParsedWorkSearchQuery;
  contentType?: ContentType;
  lengthType?: LengthType;
  serialStatus?: SerialStatus;
  tagIds?: Array<number>;
  tagMatchMode?: TagMatchMode;
  sortType: PublicWorkSort;
}

const buildTagFilterSql = (
  tagIds: Array<number> | undefined,
  tagMatchMode: TagMatchMode,
): SqlFragment => {
  if (!tagIds?.length) return EMPTY_SQL;

  const requireAll =
    tagMatchMode === 'ALL' && tagIds.length > 1
      ? sqlFragment`GROUP BY wt."work_id" HAVING COUNT(*) = ${tagIds.length}`
      : EMPTY_SQL;
  return sqlFragment`
    AND w."id" IN (
      SELECT wt."work_id"
      FROM "WorkTag" wt
      WHERE wt."tag_id" = ANY(${pgIntArrayParam(tagIds)})
      ${requireAll}
    )
  `;
};

const buildCandidatesCte = (options: PublicWorkSearchOptions): SqlFragment => {
  const typeFilter = options.contentType
    ? sqlFragment`AND w."content_type" = ${options.contentType}::"ContentType"`
    : EMPTY_SQL;
  const lengthFilter = options.lengthType
    ? sqlFragment`AND w."length_type" = ${options.lengthType}::"LengthType"`
    : EMPTY_SQL;
  const serialFilter = options.serialStatus
    ? sqlFragment`AND w."serial_status" = ${options.serialStatus}::"SerialStatus"`
    : EMPTY_SQL;
  const tagFilter = buildTagFilterSql(options.tagIds, options.tagMatchMode ?? 'ALL');
  const rawFieldsSql =
    options.parsed.mode === 'symbol_only'
      ? sqlFragment`, w."title", w."author", COALESCE(w."group", '') AS "group_text"`
      : EMPTY_SQL;

  return sqlFragment`
    candidates AS (
      SELECT
        w."id",
        w."published_at",
        w."last_chapter_published_at",
        w."search_title_compact",
        w."search_author_compact",
        w."search_group_compact"
        ${rawFieldsSql}
      FROM "Work" w
      WHERE w."status" = ${PublishStatus.Published}::"PublishStatus"
        AND w."deleted_at" IS NULL
        ${typeFilter}
        ${lengthFilter}
        ${serialFilter}
        ${tagFilter}
    )
  `;
};

const buildSymbolOnlyRankedCte = (symbolQuery: string): SqlFragment => sqlFragment`
  evaluated AS (
    SELECT
      w."id",
      w."published_at",
      w."last_chapter_published_at",
      (strpos(w."title", ${symbolQuery}) > 0) AS title_hit,
      (strpos(w."author", ${symbolQuery}) > 0) AS author_hit,
      (strpos(w."group_text", ${symbolQuery}) > 0) AS group_hit
    FROM candidates w
  ),
  ranked AS (
    SELECT
      e."id",
      e."published_at",
      e."last_chapter_published_at",
      6::integer AS match_tier,
      CASE
        WHEN e.title_hit THEN 3
        WHEN e.author_hit THEN 2
        ELSE 1
      END::integer AS field_priority,
      0::integer AS tier_bonus,
      (e.title_hit::integer + e.author_hit::integer + e.group_hit::integer - 1)::integer AS secondary_hits
    FROM evaluated e
    WHERE e.title_hit OR e.author_hit OR e.group_hit
  )
`;

const buildTermHitsJoin = ({
  fullTerms,
  partialTerms,
  canRelaxPartial,
}: ParsedWorkSearchQuery): SqlFragment => {
  const partialLengths = canRelaxPartial
    ? // eslint-disable-next-line typescript/no-misused-spread -- 与 PostgreSQL char_length 保持一致，覆盖率按 Unicode 码点计算。
      fullTerms.map((term) => (partialTerms.includes(term) ? [...term].length : 0))
    : null;
  const terms = partialLengths
    ? sqlFragment`unnest(${pgTextArrayParam(fullTerms)}, ${pgIntArrayParam(partialLengths)}) AS t(term, partial_len)`
    : sqlFragment`unnest(${pgTextArrayParam(fullTerms)}) AS t(term)`;
  const partialHits = canRelaxPartial
    ? sqlFragment`
        COUNT(*) FILTER (WHERE title_hit AND partial_len > 0)::integer AS title_p_cnt,
        COALESCE(SUM(partial_len) FILTER (WHERE title_hit), 0)::integer AS title_p_chars,
        COUNT(*) FILTER (WHERE author_hit AND partial_len > 0)::integer AS author_p_cnt,
        COALESCE(SUM(partial_len) FILTER (WHERE author_hit), 0)::integer AS author_p_chars,
        COUNT(*) FILTER (WHERE group_hit AND partial_len > 0)::integer AS group_p_cnt,
        COALESCE(SUM(partial_len) FILTER (WHERE group_hit), 0)::integer AS group_p_chars,
      `
    : EMPTY_SQL;

  return sqlFragment`
    CROSS JOIN LATERAL (
      SELECT
        ${partialHits}
        COUNT(*) FILTER (WHERE title_hit)::integer AS title_full_hits,
        COUNT(*) FILTER (WHERE author_hit)::integer AS author_full_hits,
        COUNT(*) FILTER (WHERE group_hit)::integer AS group_full_hits,
        COUNT(*) FILTER (WHERE title_hit OR author_hit OR group_hit)::integer AS any_full_hits
      FROM (
        SELECT
          t.*,
          strpos(w."search_title_compact", t.term) > 0 AS title_hit,
          strpos(w."search_author_compact", t.term) > 0 AS author_hit,
          strpos(w."search_group_compact", t.term) > 0 AS group_hit
        FROM ${terms}
        -- PERF: 避免子查询被内联后各聚合重复计算 strpos。
        OFFSET 0
      ) hits
    ) ft
  `;
};

const buildFullRankedCte = (parsed: ParsedWorkSearchQuery): SqlFragment => {
  const {
    compactQuery,
    compactLength,
    fullTerms,
    canRelaxPartial,
    trailingOmissionTerm,
    abbreviationChars,
  } = parsed;
  const hasFullTerms = fullTerms.length >= 2;
  const fullTermCount = fullTerms.length;

  const titleFullHitsSql = hasFullTerms ? sqlFragment`ft.title_full_hits` : sqlFragment`0`;
  const authorFullHitsSql = hasFullTerms ? sqlFragment`ft.author_full_hits` : sqlFragment`0`;
  const groupFullHitsSql = hasFullTerms ? sqlFragment`ft.group_full_hits` : sqlFragment`0`;

  const titleT4Sql = hasFullTerms
    ? sqlFragment`ft.title_full_hits = ${fullTermCount}`
    : sqlFragment`false`;
  const authorT4Sql = hasFullTerms
    ? sqlFragment`ft.author_full_hits = ${fullTermCount}`
    : sqlFragment`false`;
  const groupT4Sql = hasFullTerms
    ? sqlFragment`ft.group_full_hits = ${fullTermCount}`
    : sqlFragment`false`;
  const crossFieldT4bSql = hasFullTerms
    ? sqlFragment`(ft.any_full_hits = ${fullTermCount} AND ((ft.title_full_hits > 0)::integer + (ft.author_full_hits > 0)::integer + (ft.group_full_hits > 0)::integer) >= 2)`
    : sqlFragment`false`;

  const titleT5ASql = canRelaxPartial
    ? sqlFragment`(ft.title_p_cnt >= 2 AND LEAST(ft.title_p_chars, ${compactLength}) * 2 >= ${compactLength})`
    : sqlFragment`false`;
  const authorT5ASql = canRelaxPartial
    ? sqlFragment`(ft.author_p_cnt >= 2 AND LEAST(ft.author_p_chars, ${compactLength}) * 2 >= ${compactLength})`
    : sqlFragment`false`;
  const groupT5ASql = canRelaxPartial
    ? sqlFragment`(ft.group_p_cnt >= 2 AND LEAST(ft.group_p_chars, ${compactLength}) * 2 >= ${compactLength})`
    : sqlFragment`false`;

  const titleT5BSql =
    trailingOmissionTerm !== null
      ? sqlFragment`right(w."search_title_compact", char_length(${trailingOmissionTerm})) = ${trailingOmissionTerm}`
      : sqlFragment`false`;

  const abbreviationLikePattern =
    abbreviationChars !== null ? `${abbreviationChars[0]}%${abbreviationChars[1]}%` : null;
  const titleT6Sql =
    abbreviationLikePattern !== null
      ? sqlFragment`w."search_title_compact" LIKE ${abbreviationLikePattern}`
      : sqlFragment`false`;
  const titleT6PosSql =
    abbreviationChars !== null
      ? sqlFragment`strpos(substr(w."search_title_compact", 2), ${abbreviationChars[1]})`
      : sqlFragment`0`;

  const titleT5CovSql = canRelaxPartial
    ? sqlFragment`ROUND(LEAST(ft.title_p_chars, ${compactLength})::numeric * 1000 / ${compactLength})::integer`
    : sqlFragment`0`;
  const authorT5CovSql = canRelaxPartial
    ? sqlFragment`ROUND(LEAST(ft.author_p_chars, ${compactLength})::numeric * 1000 / ${compactLength})::integer`
    : sqlFragment`0`;
  const groupT5CovSql = canRelaxPartial
    ? sqlFragment`ROUND(LEAST(ft.group_p_chars, ${compactLength})::numeric * 1000 / ${compactLength})::integer`
    : sqlFragment`0`;

  return sqlFragment`
    evaluated AS (
      SELECT
        w."id",
        w."published_at",
        w."last_chapter_published_at",
        CASE
          WHEN w."search_title_compact" = ${compactQuery} THEN 8
          WHEN starts_with(w."search_title_compact", ${compactQuery}) THEN 7
          WHEN strpos(w."search_title_compact", ${compactQuery}) > 0 THEN 6
          WHEN ${titleT4Sql} THEN 5
          WHEN ${titleT5ASql} THEN 3
          WHEN ${titleT5BSql} THEN 2
          WHEN ${titleT6Sql} THEN 1
          ELSE 0
        END AS title_tier,
        CASE
          WHEN w."search_author_compact" = ${compactQuery} THEN 8
          WHEN starts_with(w."search_author_compact", ${compactQuery}) THEN 7
          WHEN strpos(w."search_author_compact", ${compactQuery}) > 0 THEN 6
          WHEN ${authorT4Sql} THEN 5
          WHEN ${authorT5ASql} THEN 3
          ELSE 0
        END AS author_tier,
        CASE
          WHEN w."search_group_compact" = ${compactQuery} THEN 8
          WHEN starts_with(w."search_group_compact", ${compactQuery}) THEN 7
          WHEN strpos(w."search_group_compact", ${compactQuery}) > 0 THEN 6
          WHEN ${groupT4Sql} THEN 5
          WHEN ${groupT5ASql} THEN 3
          ELSE 0
        END AS group_tier,
        ${crossFieldT4bSql} AS cross_field_t4b,
        ${titleFullHitsSql} AS title_full_hits,
        ${authorFullHitsSql} AS author_full_hits,
        ${groupFullHitsSql} AS group_full_hits,
        ${titleT5CovSql} AS title_t5_cov,
        ${authorT5CovSql} AS author_t5_cov,
        ${groupT5CovSql} AS group_t5_cov,
        ${titleT6PosSql} AS title_t6_pos
      FROM candidates w
      ${hasFullTerms ? buildTermHitsJoin(parsed) : EMPTY_SQL}
    ),
    combined AS (
      SELECT
        e.*,
        GREATEST(
          e.title_tier,
          e.author_tier,
          e.group_tier,
          CASE WHEN e.cross_field_t4b THEN 4 ELSE 0 END
        ) AS match_tier
      FROM evaluated e
    ),
    with_priority AS (
      SELECT
        c.*,
        CASE
          WHEN c.match_tier = 4 THEN
            CASE
              WHEN c.title_full_hits > 0 THEN 3
              WHEN c.author_full_hits > 0 THEN 2
              ELSE 1
            END
          WHEN c.title_tier = c.match_tier THEN 3
          WHEN c.author_tier = c.match_tier THEN 2
          ELSE 1
        END AS field_priority
      FROM combined c
      WHERE c.match_tier > 0
    ),
    ranked AS (
      SELECT
        p."id",
        p."published_at",
        p."last_chapter_published_at",
        p.match_tier::integer AS match_tier,
        p.field_priority::integer AS field_priority,
        CASE
          WHEN p.match_tier = 3 THEN
            CASE
              WHEN p.field_priority = 3 THEN p.title_t5_cov
              WHEN p.field_priority = 2 THEN p.author_t5_cov
              ELSE p.group_t5_cov
            END
          WHEN p.match_tier = 1 THEN -p.title_t6_pos
          ELSE 0
        END::integer AS tier_bonus,
        CASE
          WHEN p.match_tier = 4 THEN
            ((p.title_full_hits > 0)::integer + (p.author_full_hits > 0)::integer + (p.group_full_hits > 0)::integer - 1)
          ELSE
            GREATEST(0, (p.title_tier > 0)::integer + (p.author_tier > 0)::integer + (p.group_tier > 0)::integer - 1)
        END::integer AS secondary_hits
      FROM with_priority p
    )
  `;
};

const buildSearchSql = (options: PublicWorkSearchOptions) => {
  const { parsed, sortType } = options;
  const rankedCte =
    parsed.mode === 'symbol_only'
      ? buildSymbolOnlyRankedCte(parsed.symbolQuery)
      : buildFullRankedCte(parsed);
  const timeOrderSql =
    sortType === 'UPDATE'
      ? sqlFragment`r."last_chapter_published_at" DESC NULLS LAST`
      : sqlFragment`r."published_at" DESC NULLS LAST`;

  return {
    withClause: sqlFragment`WITH ${buildCandidatesCte(options)}, ${rankedCte}`,
    orderedIds: sqlFragment`
      SELECT r."id"
      FROM ranked r
      ORDER BY
        r.match_tier DESC,
        r.field_priority DESC,
        r.tier_bonus DESC,
        r.secondary_hits DESC,
        ${timeOrderSql},
        r."id" DESC
    `,
  };
};

export const buildPublicWorkSearchPagePlan = (
  options: PublicWorkSearchOptions & { skip: number; take: number },
) => {
  const { withClause, orderedIds } = buildSearchSql(options);
  return staticDb.raw.sql`
    ${withClause}
    SELECT
      (SELECT COUNT(*)::integer FROM ranked) AS total,
      COALESCE(to_jsonb(ARRAY(${orderedIds} OFFSET ${options.skip} LIMIT ${options.take})), '[]'::jsonb) AS ids
  `
    .returnsRow({ total: 'pg/int4@1', ids: 'pg/jsonb@1' })
    .build();
};

export const buildPublicWorkSuggestPlan = (parsed: ParsedWorkSearchQuery, take: number) => {
  const { withClause, orderedIds } = buildSearchSql({ parsed, sortType: 'UPDATE' });
  return staticDb.raw.sql`${withClause} ${orderedIds} LIMIT ${take}`
    .returnsRow({ id: 'pg/int4@1' })
    .build();
};
