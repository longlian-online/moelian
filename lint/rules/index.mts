import type { OxlintPlugin } from './comment-utils.mts';
import { maxCommentLines } from './max-comment-lines.mts';
import { singleLineJsdoc } from './single-line-jsdoc.mts';

const plugin: OxlintPlugin = {
  meta: { name: 'moelian' },
  rules: {
    'max-comment-lines': maxCommentLines,
    'single-line-jsdoc': singleLineJsdoc,
  },
};

export default plugin;
