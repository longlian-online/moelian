import { defineMeta, ProcedureContract } from '@orpc/contract';
import type { RouterContract } from '@orpc/contract';
import { getOpenAPIMeta } from '@orpc/openapi';

import {
  areRateLimitRulesEqual,
  DEFAULT_GLOBAL_RATE_LIMIT_RULE,
  GLOBAL_DEFAULT_RULE_KEY,
  RateLimitRuleKeySchema,
  RateLimitRuleSchema,
} from './common/rate-limit.ts';
import type { RateLimitCatalogEntry, RateLimitDomain, RateLimitRule } from './common/rate-limit.ts';

export interface RateLimitMeta {
  key?: string;
  label?: string;
  unit?: string;
  featured?: boolean;
  defaultRule: RateLimitRule;
}

export const [rateLimit, getRateLimitMeta] = defineMeta(
  'rateLimit',
  (incoming: RateLimitMeta, current) => ({ ...current, ...incoming }),
);

const resolveDomain = (segments: Array<string>): RateLimitDomain => {
  const top = segments[0];
  if (top === 'public' || top === 'user' || top === 'auth') {
    return top;
  }
  return 'public';
};

const isAdminRoutePath = (path: string): boolean => path === '/admin' || path.startsWith('/admin/');

const visitRouter = (
  node: RouterContract,
  segments: Array<string>,
  entriesByKey: Map<string, RateLimitCatalogEntry>,
): void => {
  if (segments[0] === 'admin') return;

  if (node instanceof ProcedureContract) {
    const openApi = getOpenAPIMeta(node);
    if (!openApi?.path || !openApi.method) {
      const label = segments.join('.') || '<root>';
      throw new Error(`限流目录路由契约 ${label} 缺少 OpenAPI method 或 path 元数据`);
    }
    if (isAdminRoutePath(openApi.path)) return;

    const meta = getRateLimitMeta(node);
    const ruleKey = RateLimitRuleKeySchema.parse(meta?.key ?? segments.join('.'));
    const domain = resolveDomain(segments);
    const defaultRule = meta
      ? RateLimitRuleSchema.parse(meta.defaultRule)
      : DEFAULT_GLOBAL_RATE_LIMIT_RULE;
    const summary = openApi.summary ?? ruleKey;
    const route = {
      method: openApi.method.toUpperCase(),
      path: openApi.path,
      summary,
    };

    const existing = entriesByKey.get(ruleKey);
    if (existing) {
      if (existing.hasExplicitDefault !== Boolean(meta)) {
        throw new Error(`共享限流策略键 ${ruleKey} 必须在全部关联路由上保持一致的默认规则声明`);
      }
      if (!areRateLimitRulesEqual(existing.defaultRule, defaultRule)) {
        throw new Error(`共享限流策略键 ${ruleKey} 声明了冲突的 defaultRule`);
      }
      existing.routes.push(route);
      existing.featured = existing.featured || Boolean(meta?.featured);
      return;
    }

    entriesByKey.set(ruleKey, {
      ruleKey,
      domain,
      label: meta?.label ?? summary,
      unit: meta?.unit ?? '次',
      featured: Boolean(meta?.featured),
      hasExplicitDefault: Boolean(meta),
      routes: [route],
      defaultRule,
    });
    return;
  }

  for (const [key, child] of Object.entries(node)) {
    visitRouter(child, [...segments, key], entriesByKey);
  }
};

const getEntrySortRank = (entry: RateLimitCatalogEntry): number => {
  if (entry.ruleKey === GLOBAL_DEFAULT_RULE_KEY) return 0;
  if (entry.featured) return 1;
  if (entry.hasExplicitDefault) return 2;
  return 3;
};

export const collectRateLimitCatalog = (router: RouterContract): Array<RateLimitCatalogEntry> => {
  const entriesByKey = new Map<string, RateLimitCatalogEntry>();
  entriesByKey.set(GLOBAL_DEFAULT_RULE_KEY, {
    ruleKey: GLOBAL_DEFAULT_RULE_KEY,
    domain: 'system',
    label: '全站默认兜底',
    unit: '次',
    featured: true,
    hasExplicitDefault: true,
    routes: [],
    defaultRule: DEFAULT_GLOBAL_RATE_LIMIT_RULE,
  });

  visitRouter(router, [], entriesByKey);

  return [...entriesByKey.values()].toSorted((a, b) => getEntrySortRank(a) - getEntrySortRank(b));
};
