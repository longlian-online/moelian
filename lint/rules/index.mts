import { adminArchitecture } from './admin-architecture.mts';
import { apiArchitecture } from './api-architecture.mts';
import type { OxlintPlugin } from './comment-utils.mts';
import { mainSsrSafety } from './main-ssr-safety.mts';
import { maxCommentLines } from './max-comment-lines.mts';
import { noFlexScrollContainer } from './no-flex-scroll-container.mts';
import { noUnsafeDnd } from './no-unsafe-dnd.mts';
import { noUnsafeOverlayClose } from './no-unsafe-overlay-close.mts';
import { preferMonotonicClock } from './prefer-monotonic-clock.mts';
import { singleLineJsdoc } from './single-line-jsdoc.mts';

const plugin: OxlintPlugin = {
  meta: { name: 'moelian' },
  rules: {
    'admin-architecture': adminArchitecture,
    'api-architecture': apiArchitecture,
    'main-ssr-safety': mainSsrSafety,
    'max-comment-lines': maxCommentLines,
    'no-flex-scroll-container': noFlexScrollContainer,
    'no-unsafe-dnd': noUnsafeDnd,
    'no-unsafe-overlay-close': noUnsafeOverlayClose,
    'prefer-monotonic-clock': preferMonotonicClock,
    'single-line-jsdoc': singleLineJsdoc,
  },
};

export default plugin;
