import { apiArchitecture } from './api-architecture.mts';
import type { OxlintPlugin } from './comment-utils.mts';
import { maxCommentLines } from './max-comment-lines.mts';
import { noFlexScrollContainer } from './no-flex-scroll-container.mts';
import { noUnsafeDnd } from './no-unsafe-dnd.mts';
import { singleLineJsdoc } from './single-line-jsdoc.mts';

const plugin: OxlintPlugin = {
  meta: { name: 'moelian' },
  rules: {
    'api-architecture': apiArchitecture,
    'max-comment-lines': maxCommentLines,
    'no-flex-scroll-container': noFlexScrollContainer,
    'no-unsafe-dnd': noUnsafeDnd,
    'single-line-jsdoc': singleLineJsdoc,
  },
};

export default plugin;
