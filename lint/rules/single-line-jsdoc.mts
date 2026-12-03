import { stripDecoration } from './comment-utils.mts';
import type { OxlintRule } from './comment-utils.mts';

const contentLines = (value: string): Array<string> =>
  value
    .split('\n')
    .map(stripDecoration)
    .filter((line) => line.length > 0);

export const singleLineJsdoc: OxlintRule = {
  meta: {
    docs: {
      description: 'Write a JSDoc holding one line of prose on one source line.',
    },
    messages: {
      collapse: 'A one-line JSDoc belongs on one line: `/** … */`, not a three-line block.',
    },
    schema: [],
    type: 'suggestion',
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type !== 'Block') continue;
          if (!comment.value.startsWith('*')) continue;
          if (!comment.value.includes('\n')) continue;

          const [only, ...rest] = contentLines(comment.value);

          if (rest.length > 0 || !only || only.startsWith('@')) continue;

          context.report({ loc: comment.loc, messageId: 'collapse' });
        }
      },
    };
  },
};
