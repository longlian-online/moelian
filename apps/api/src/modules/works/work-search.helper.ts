import type {
  ContentType,
  ParsedWorkSearchQuery,
  PublicWorkSort,
  TagMatchMode,
} from '@moelian/contracts/common';
import { Prisma, PublishStatus } from '@moelian/db';

export interface PublicWorkSearchSqlOptions {
  parsed: ParsedWorkSearchQuery;
  contentType?: ContentType;
  uniqueTags?: Array<string>;
  tagMatchMode?: TagMatchMode;
  sortType: PublicWorkSort;
  skip: number;
  take: number;
}

export interface PublicWorkSearchPageRow {
  total: number;
  ids: Array<number>;
}

const buildTagFilterSql = (
  uniqueTags: Array<string> | undefined,
  tagMatchMode: TagMatchMode,
): Prisma.Sql => {
  if (!uniqueTags || uniqueTags.length === 0) {
    return Prisma.empty;
  }
  if (tagMatchMode === 'ANY') {
    return Prisma.sql`
      AND EXISTS (
        SELECT 1
        FROM "WorkTag" wt
        JOIN "Tag" t ON t."id" = wt."tag_id"
        WHERE wt."work_id" = w."id"
          AND t."deleted_at" IS NULL
          AND t."name" = ANY(${uniqueTags}::text[])
      )
    `;
  }
  return Prisma.sql`
    AND (
      SELECT COUNT(DISTINCT t."name")
      FROM "WorkTag" wt
      JOIN "Tag" t ON t."id" = wt."tag_id"
      WHERE wt."work_id" = w."id"
        AND t."deleted_at" IS NULL
        AND t."name" = ANY(${uniqueTags}::text[])
    ) = ${uniqueTags.length}
  `;
};

const buildCandidatesCte = (options: {
  contentType?: ContentType;
  uniqueTags?: Array<string>;
  tagMatchMode?: TagMatchMode;
  includeRawFields: boolean;
}): Prisma.Sql => {
  const typeFilter = options.contentType
    ? Prisma.sql`AND w."content_type" = ${options.contentType}::"ContentType"`
    : Prisma.empty;
  const tagFilter = buildTagFilterSql(options.uniqueTags, options.tagMatchMode ?? 'ALL');
  const rawFieldsSql = options.includeRawFields
    ? Prisma.sql`, w."title", w."author", COALESCE(w."group", '') AS "group_text"`
    : Prisma.empty;

  return Prisma.sql`
    candidates AS (
      SELECT
        w."id",
        w."created_at",
        w."last_chapter_published_at",
        w."search_title_compact",
        w."search_author_compact",
        w."search_group_compact"
        ${rawFieldsSql}
      FROM "Work" w
      WHERE w."status" = ${PublishStatus.Published}::"PublishStatus"
        AND w."deleted_at" IS NULL
        ${typeFilter}
        ${tagFilter}
    )
  `;
};

const buildSymbolOnlyRankedCte = (symbolQuery: string): Prisma.Sql => Prisma.sql`
  evaluated AS (
    SELECT
      w."id",
      w."created_at",
      w."last_chapter_published_at",
      (strpos(w."title", ${symbolQuery}) > 0) AS title_hit,
      (strpos(w."author", ${symbolQuery}) > 0) AS author_hit,
      (strpos(w."group_text", ${symbolQuery}) > 0) AS group_hit
    FROM candidates w
  ),
  ranked AS (
    SELECT
      e."id",
      e."created_at",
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

const buildFullRankedCte = (parsed: ParsedWorkSearchQuery): Prisma.Sql => {
  const {
    compactQuery,
    compactLength,
    fullTerms,
    partialTerms,
    canRelaxPartial,
    trailingOmissionTerm,
    abbreviationChars,
  } = parsed;
  const hasFullTerms = fullTerms.length >= 2;
  const fullTermCount = fullTerms.length;

  const fullTermsJoin = hasFullTerms
    ? Prisma.sql`
        LEFT JOIN LATERAL (
          SELECT
            COUNT(*) FILTER (WHERE strpos(w."search_title_compact", t.term) > 0)::integer AS title_full_hits,
            COUNT(*) FILTER (WHERE strpos(w."search_author_compact", t.term) > 0)::integer AS author_full_hits,
            COUNT(*) FILTER (WHERE strpos(w."search_group_compact", t.term) > 0)::integer AS group_full_hits,
            COUNT(*) FILTER (
              WHERE strpos(w."search_title_compact", t.term) > 0
                 OR strpos(w."search_author_compact", t.term) > 0
                 OR strpos(w."search_group_compact", t.term) > 0
            )::integer AS any_full_hits
          FROM unnest(${fullTerms}::text[]) AS t(term)
        ) ft ON true
      `
    : Prisma.empty;

  const partialTermsJoin = canRelaxPartial
    ? Prisma.sql`
        LEFT JOIN LATERAL (
          SELECT
            COUNT(*) FILTER (WHERE strpos(w."search_title_compact", p.term) > 0)::integer AS title_p_cnt,
            COALESCE(SUM(char_length(p.term)) FILTER (WHERE strpos(w."search_title_compact", p.term) > 0), 0)::integer AS title_p_chars,
            COUNT(*) FILTER (WHERE strpos(w."search_author_compact", p.term) > 0)::integer AS author_p_cnt,
            COALESCE(SUM(char_length(p.term)) FILTER (WHERE strpos(w."search_author_compact", p.term) > 0), 0)::integer AS author_p_chars,
            COUNT(*) FILTER (WHERE strpos(w."search_group_compact", p.term) > 0)::integer AS group_p_cnt,
            COALESCE(SUM(char_length(p.term)) FILTER (WHERE strpos(w."search_group_compact", p.term) > 0), 0)::integer AS group_p_chars
          FROM unnest(${partialTerms}::text[]) AS p(term)
        ) pt ON true
      `
    : Prisma.empty;

  const titleFullHitsSql = hasFullTerms ? Prisma.sql`ft.title_full_hits` : Prisma.sql`0`;
  const authorFullHitsSql = hasFullTerms ? Prisma.sql`ft.author_full_hits` : Prisma.sql`0`;
  const groupFullHitsSql = hasFullTerms ? Prisma.sql`ft.group_full_hits` : Prisma.sql`0`;

  const titleT4Sql = hasFullTerms
    ? Prisma.sql`ft.title_full_hits = ${fullTermCount}`
    : Prisma.sql`false`;
  const authorT4Sql = hasFullTerms
    ? Prisma.sql`ft.author_full_hits = ${fullTermCount}`
    : Prisma.sql`false`;
  const groupT4Sql = hasFullTerms
    ? Prisma.sql`ft.group_full_hits = ${fullTermCount}`
    : Prisma.sql`false`;
  const crossFieldT4bSql = hasFullTerms
    ? Prisma.sql`(ft.any_full_hits = ${fullTermCount} AND ((ft.title_full_hits > 0)::integer + (ft.author_full_hits > 0)::integer + (ft.group_full_hits > 0)::integer) >= 2)`
    : Prisma.sql`false`;

  const titleT5ASql = canRelaxPartial
    ? Prisma.sql`(pt.title_p_cnt >= 2 AND LEAST(pt.title_p_chars, ${compactLength}) * 2 >= ${compactLength})`
    : Prisma.sql`false`;
  const authorT5ASql = canRelaxPartial
    ? Prisma.sql`(pt.author_p_cnt >= 2 AND LEAST(pt.author_p_chars, ${compactLength}) * 2 >= ${compactLength})`
    : Prisma.sql`false`;
  const groupT5ASql = canRelaxPartial
    ? Prisma.sql`(pt.group_p_cnt >= 2 AND LEAST(pt.group_p_chars, ${compactLength}) * 2 >= ${compactLength})`
    : Prisma.sql`false`;

  const titleT5BSql =
    trailingOmissionTerm !== null
      ? Prisma.sql`right(w."search_title_compact", char_length(${trailingOmissionTerm})) = ${trailingOmissionTerm}`
      : Prisma.sql`false`;

  const abbreviationLikePattern =
    abbreviationChars !== null ? `${abbreviationChars[0]}%${abbreviationChars[1]}%` : null;
  const titleT6Sql =
    abbreviationLikePattern !== null
      ? Prisma.sql`w."search_title_compact" LIKE ${abbreviationLikePattern}`
      : Prisma.sql`false`;
  const titleT6PosSql =
    abbreviationChars !== null
      ? Prisma.sql`strpos(substr(w."search_title_compact", 2), ${abbreviationChars[1]})`
      : Prisma.sql`0`;

  const titleT5CovSql = canRelaxPartial
    ? Prisma.sql`ROUND(LEAST(pt.title_p_chars, ${compactLength})::numeric * 1000 / ${compactLength})::integer`
    : Prisma.sql`0`;
  const authorT5CovSql = canRelaxPartial
    ? Prisma.sql`ROUND(LEAST(pt.author_p_chars, ${compactLength})::numeric * 1000 / ${compactLength})::integer`
    : Prisma.sql`0`;
  const groupT5CovSql = canRelaxPartial
    ? Prisma.sql`ROUND(LEAST(pt.group_p_chars, ${compactLength})::numeric * 1000 / ${compactLength})::integer`
    : Prisma.sql`0`;

  return Prisma.sql`
    evaluated AS (
      SELECT
        w."id",
        w."created_at",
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
      ${fullTermsJoin}
      ${partialTermsJoin}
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
        p."created_at",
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

const buildRankedCte = (parsed: ParsedWorkSearchQuery): Prisma.Sql =>
  parsed.mode === 'symbol_only'
    ? buildSymbolOnlyRankedCte(parsed.symbolQuery)
    : buildFullRankedCte(parsed);

/** 构造恒定单行分页统计与严格多维分档排序的公开作品搜索 SQL。 */
export const buildPublicWorkSearchPageSql = (options: PublicWorkSearchSqlOptions): Prisma.Sql => {
  const candidatesCte = buildCandidatesCte({
    ...options,
    includeRawFields: options.parsed.mode === 'symbol_only',
  });
  const rankedCte = buildRankedCte(options.parsed);
  const timeOrderSql =
    options.sortType === 'UPDATE'
      ? Prisma.sql`r."last_chapter_published_at" DESC NULLS LAST`
      : Prisma.sql`r."created_at" DESC`;

  return Prisma.sql`
    WITH ${candidatesCte},
    ${rankedCte}
    SELECT
      (SELECT COUNT(*)::integer FROM ranked) AS total,
      ARRAY(
        SELECT r."id"::integer
        FROM ranked r
        ORDER BY
          r.match_tier DESC,
          r.field_priority DESC,
          r.tier_bonus DESC,
          r.secondary_hits DESC,
          ${timeOrderSql},
          r."id" DESC
        OFFSET ${options.skip}
        LIMIT ${options.take}
      ) AS ids
  `;
};
