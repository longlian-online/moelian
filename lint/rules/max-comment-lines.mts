import type { OxlintComment, OxlintRule } from './comment-utils.mts';
import { stripDecoration } from './comment-utils.mts';

const PROSE_LIMIT = 2;

const MESSAGES = {
  block:
    'JSDoc carries {{count}} lines of prose. Keep it to two: the contract the signature cannot state (units, normalization, bounds) and at most one @example; move design rationale to docs.',
  line: 'Comment runs {{count}} lines. Keep it to two: state the why, and move longer arguments to docs.',
};

const countProse = (value: string): number => {
  const lines = value.split('\n').map(stripDecoration);
  const exampleAt = lines.findIndex((line) => line.startsWith('@example'));
  const prose = exampleAt === -1 ? lines : lines.slice(0, exampleAt);

  return prose.filter((line) => line.length > 0 && !line.startsWith('@')).length;
};

const isMultilineJsdocAllowed = (options: ReadonlyArray<unknown>): boolean => {
  const first = options[0];
  return (
    typeof first === 'object' &&
    first !== null &&
    'allowMultilineJsdoc' in first &&
    first.allowMultilineJsdoc === true
  );
};

export const maxCommentLines: OxlintRule = {
  meta: {
    docs: {
      description:
        'Keep a comment to two prose lines: the why at the code site, longer arguments in docs.',
    },
    messages: MESSAGES,
    schema: [
      {
        type: 'object',
        properties: {
          allowMultilineJsdoc: { type: 'boolean' },
        },
        additionalProperties: false,
      },
    ],
    type: 'suggestion',
  },
  create(context) {
    const allowMultilineJsdoc = isMultilineJsdocAllowed(context.options);

    return {
      Program() {
        const comments = context.sourceCode
          .getAllComments()
          .toSorted((a, b) => a.range[0] - b.range[0]);
        const lineComments = comments.filter((comment) => comment.type === 'Line');
        const runs: Array<Array<OxlintComment>> = [];

        for (const comment of lineComments) {
          const run = runs.at(-1);
          const previous = run?.at(-1);

          if (run && previous && comment.loc.start.line === previous.loc.end.line + 1) {
            run.push(comment);
          } else {
            runs.push([comment]);
          }
        }

        for (const run of runs) {
          const first = run[0];
          if (run.length > PROSE_LIMIT && first) {
            context.report({
              loc: first.loc,
              messageId: 'line',
              data: { count: String(run.length) },
            });
          }
        }

        for (const comment of comments) {
          if (comment.type !== 'Block') continue;

          const isJsdoc = comment.value.startsWith('*');
          if (isJsdoc && allowMultilineJsdoc) continue;

          const count = countProse(comment.value);

          if (count > PROSE_LIMIT) {
            context.report({
              loc: comment.loc,
              messageId: isJsdoc ? 'block' : 'line',
              data: { count: String(count) },
            });
          }
        }
      },
    };
  },
};
