import type { OxlintRule } from './comment-utils.mts';
import { extractJsxClassBranches, findJsxAttr } from './jsx-class-utils.mts';
import type { JSXElementNode, JSXOpeningElementNode } from './jsx-class-utils.mts';

const BUILTIN_SCROLL_BODIES = new Set(['Modal', 'Drawer', 'AlertDialog']);

const FLEX_COL_RE = /^(?:[a-z0-9-]+:)*flex-col(?:-reverse)?$/;
const VERTICAL_SCROLL_RE = /^(?:[a-z0-9-]+:)*overflow-(?:y-)?(?:auto|scroll)$/;
const OVERFLOW_VISIBLE_RE = /^(?:[a-z0-9-]+:)*overflow-(?:y-)?visible$/;
const MIN_H_ZERO_RE = /^(?:[a-z0-9-]+:)*min-h-0$/;

const MESSAGES = {
  flexColScroll:
    '禁止在同一元素上同时声明 flex-col 与纵向滚动；带 overflow-hidden 或固定高度的子项会因 flex-shrink: 1 被挤扁。请让滚动容器保持块级，在内部包裹独立的 flex flex-col 容器。',
  builtInScrollBody:
    'HeroUI {{component}} 默认自带纵向滚动，禁止直接叠加 flex-col；请在内部包裹独立的 flex flex-col 容器。',
  formScrollChain:
    '包裹 {{component}} 的 <form> 必须声明 flex-col 与 min-h-0（推荐 flex min-h-0 flex-1 flex-col），以维持弹窗内部滚动链并防止底栏被裁切。',
};

const getBuiltInScrollBodyName = (opening: JSXOpeningElementNode): string | null => {
  if (
    opening.name.type === 'JSXMemberExpression' &&
    opening.name.object.type === 'JSXIdentifier' &&
    BUILTIN_SCROLL_BODIES.has(opening.name.object.name) &&
    opening.name.property.name === 'Body'
  ) {
    return `${opening.name.object.name}.Body`;
  }
  return null;
};

const findDirectScrollBodyChild = (element: JSXElementNode): string | null => {
  for (const child of element.children) {
    if (child.type === 'JSXElement') {
      const name = getBuiltInScrollBodyName(child.openingElement);
      if (name !== null) {
        return name;
      }
    }
  }
  return null;
};

export const noFlexScrollContainer: OxlintRule = {
  meta: {
    docs: {
      description:
        'Disallow vertical flex-col on vertical scroll containers and require flex scroll chains on form wrappers around dialog bodies.',
    },
    messages: MESSAGES,
    schema: [],
    type: 'problem',
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const classNameAttr = findJsxAttr(node, 'className');
        if (classNameAttr === null) {
          return;
        }
        const branches = extractJsxClassBranches(classNameAttr);
        const builtInBodyName = getBuiltInScrollBodyName(node);

        for (const tokens of branches) {
          const hasFlexCol = tokens.some((token) => FLEX_COL_RE.test(token));
          if (!hasFlexCol) {
            continue;
          }

          if (builtInBodyName !== null) {
            const overridesVisible = tokens.some((token) => OVERFLOW_VISIBLE_RE.test(token));
            if (!overridesVisible) {
              context.report({
                node: classNameAttr,
                messageId: 'builtInScrollBody',
                data: { component: builtInBodyName },
              });
              return;
            }
          }

          const hasVerticalScroll = tokens.some((token) => VERTICAL_SCROLL_RE.test(token));
          if (hasVerticalScroll) {
            context.report({
              node: classNameAttr,
              messageId: 'flexColScroll',
            });
            return;
          }
        }
      },
      JSXElement(node) {
        if (
          node.openingElement.name.type !== 'JSXIdentifier' ||
          node.openingElement.name.name !== 'form'
        ) {
          return;
        }
        const directBodyName = findDirectScrollBodyChild(node);
        if (directBodyName === null) {
          return;
        }
        const classNameAttr = findJsxAttr(node.openingElement, 'className');
        const branches = extractJsxClassBranches(classNameAttr);
        const allValid = branches.every(
          (tokens) =>
            tokens.some((token) => FLEX_COL_RE.test(token)) &&
            tokens.some((token) => MIN_H_ZERO_RE.test(token)),
        );
        if (!allValid) {
          context.report({
            node: classNameAttr ?? node.openingElement,
            messageId: 'formScrollChain',
            data: { component: directBodyName },
          });
        }
      },
    };
  },
};
