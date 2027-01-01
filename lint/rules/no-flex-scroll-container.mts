import type { OxlintRule } from './comment-utils.mts';
import type { JSXElementNode, JSXOpeningElementNode } from './jsx-class-utils.mts';
import { extractJsxClassBranches, findJsxAttr } from './jsx-class-utils.mts';

const BUILTIN_SCROLL_BODIES = new Set(['Modal', 'Drawer', 'AlertDialog']);
const DIALOG_FOCUS_BUFFER_BODIES = new Set(['Modal.Body', 'AlertDialog.Body']);

const FLEX_COL_RE = /^(?:[a-z0-9-]+:)*flex-col(?:-reverse)?$/;
const VERTICAL_SCROLL_RE = /^(?:[a-z0-9-]+:)*overflow-(?:y-)?(?:auto|scroll)$/;
const OVERFLOW_VISIBLE_RE = /^(?:[a-z0-9-]+:)*overflow-(?:y-)?visible$/;
const MIN_H_ZERO_RE = /^(?:[a-z0-9-]+:)*min-h-0$/;
const HORIZONTAL_PADDING_ZERO_UTILITIES = new Set(['p-0', 'px-0', 'pl-0', 'pr-0', 'ps-0', 'pe-0']);
const HORIZONTAL_MARGIN_ZERO_UTILITIES = new Set(['m-0', 'mx-0', 'ml-0', 'mr-0', 'ms-0', 'me-0']);
const BOTH_SIDES_MARGIN_ZERO_UTILITIES = new Set(['m-0', 'mx-0']);

const stripVariantAndImportant = (token: string): string => {
  const lastColon = token.lastIndexOf(':');
  const utility = lastColon >= 0 ? token.slice(lastColon + 1) : token;
  return utility.endsWith('!') ? utility.slice(0, -1) : utility;
};

const MESSAGES = {
  flexColScroll:
    '禁止在同一元素上同时声明 flex-col 与纵向滚动；带 overflow-hidden 或固定高度的子项会因 flex-shrink: 1 被挤扁。请让滚动容器保持块级，在内部包裹独立的 flex flex-col 容器。',
  builtInScrollBody:
    'HeroUI {{component}} 默认自带纵向滚动，禁止直接叠加 flex-col；请在内部包裹独立的 flex flex-col 容器。',
  formScrollChain:
    '包裹 {{component}} 的 <form> 必须声明 flex-col 与 min-h-0（推荐 flex min-h-0 flex-1 flex-col），以维持弹窗内部滚动链并防止底栏被裁切。',
  dialogFocusBufferStripped:
    '禁止在 {{component}} 上清除水平边距或水平内边距（如 m-0 / px-0 / p-0），否则会抵消滚动视口的聚焦环负边距缓冲，导致内部输入框/按钮聚焦边框被左右裁切；如需收紧上下间距请仅使用 mt-0! / py-*。',
  drawerUnpairedZeroPadding:
    '在 Drawer.Body 上使用 p-0 / px-0 清空内边距时必须同时声明 m-0 或 mx-0，以抵消 HeroUI 默认的水平负边距缓冲，并确保内部子容器自带至少 4px 水平内边距以免裁切聚焦环。',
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
        'Disallow vertical flex-col on vertical scroll containers, protect dialog scroll focus buffers, and require flex scroll chains on form wrappers around dialog bodies.',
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
          if (hasFlexCol) {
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

          if (builtInBodyName !== null && DIALOG_FOCUS_BUFFER_BODIES.has(builtInBodyName)) {
            const stripsHorizontalBuffer = tokens.some((token) => {
              const utility = stripVariantAndImportant(token);
              return (
                HORIZONTAL_PADDING_ZERO_UTILITIES.has(utility) ||
                HORIZONTAL_MARGIN_ZERO_UTILITIES.has(utility)
              );
            });
            if (stripsHorizontalBuffer) {
              context.report({
                node: classNameAttr,
                messageId: 'dialogFocusBufferStripped',
                data: { component: builtInBodyName },
              });
              return;
            }
          }

          if (builtInBodyName === 'Drawer.Body') {
            const clearsHorizontalPadding = tokens.some((token) =>
              HORIZONTAL_PADDING_ZERO_UTILITIES.has(stripVariantAndImportant(token)),
            );
            const clearsHorizontalMargin = tokens.some((token) =>
              BOTH_SIDES_MARGIN_ZERO_UTILITIES.has(stripVariantAndImportant(token)),
            );
            if (clearsHorizontalPadding && !clearsHorizontalMargin) {
              context.report({
                node: classNameAttr,
                messageId: 'drawerUnpairedZeroPadding',
              });
              return;
            }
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
