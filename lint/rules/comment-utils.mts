import type { RuleTester } from 'oxlint/plugins-dev';

export type OxlintRule = Parameters<RuleTester['run']>[1];
type OxlintContext = Parameters<NonNullable<OxlintRule['create']>>[0];
export type OxlintComment = ReturnType<OxlintContext['sourceCode']['getAllComments']>[number];

export interface OxlintPlugin {
  meta: {
    name: string;
  };
  rules: Record<string, OxlintRule>;
}

const LEADING_STAR_RE = /^\*\s?/;

export const stripDecoration = (line: string): string =>
  line.trim().replace(LEADING_STAR_RE, '').trim();
