import type { OxlintRule } from './comment-utils.mts';

type RuleVisitor = ReturnType<NonNullable<OxlintRule['create']>>;
type JSXElementNode = Parameters<NonNullable<RuleVisitor['JSXElement']>>[0];
type JSXOpeningElementNode = Parameters<NonNullable<RuleVisitor['JSXOpeningElement']>>[0];
type JSXAttributeNode = Extract<
  JSXOpeningElementNode['attributes'][number],
  { readonly type: 'JSXAttribute' }
>;
type ExpressionNode = Extract<
  NonNullable<JSXAttributeNode['value']>,
  { readonly type: 'JSXExpressionContainer' }
>['expression'];

const BUILTIN_SCROLL_BODIES = new Set(['Modal', 'Drawer', 'AlertDialog']);
const MAX_BRANCH_COMBINATIONS = 16;

const FLEX_COL_RE = /^(?:[a-z0-9-]+:)*flex-col(?:-reverse)?$/;
const VERTICAL_SCROLL_RE = /^(?:[a-z0-9-]+:)*overflow-(?:y-)?(?:auto|scroll)$/;
const OVERFLOW_VISIBLE_RE = /^(?:[a-z0-9-]+:)*overflow-(?:y-)?visible$/;
const MIN_H_ZERO_RE = /^(?:[a-z0-9-]+:)*min-h-0$/;
const WHITESPACE_RE = /\s+/;

const MESSAGES = {
  flexColScroll:
    '禁止在同一元素上同时声明 flex-col 与纵向滚动；带 overflow-hidden 或固定高度的子项会因 flex-shrink: 1 被挤扁。请让滚动容器保持块级，在内部包裹独立的 flex flex-col 容器。',
  builtInScrollBody:
    'HeroUI {{component}} 默认自带纵向滚动，禁止直接叠加 flex-col；请在内部包裹独立的 flex flex-col 容器。',
  formScrollChain:
    '包裹 {{component}} 的 <form> 必须声明 flex-col 与 min-h-0（推荐 flex min-h-0 flex-1 flex-col），以维持弹窗内部滚动链并防止底栏被裁切。',
};

const splitTokens = (raw: string): Array<string> =>
  raw
    .trim()
    .split(WHITESPACE_RE)
    .filter((token) => token.length > 0);

const combineBranches = (
  left: ReadonlyArray<ReadonlyArray<string>>,
  right: ReadonlyArray<ReadonlyArray<string>>,
): Array<Array<string>> => {
  const result: Array<Array<string>> = [];
  for (const l of left) {
    for (const r of right) {
      result.push([...l, ...r]);
      if (result.length >= MAX_BRANCH_COMBINATIONS) {
        return result;
      }
    }
  }
  return result;
};

const extractExpressionBranches = (expr: ExpressionNode): Array<Array<string>> => {
  if (expr.type === 'Literal' && typeof expr.value === 'string') {
    return [splitTokens(expr.value)];
  }
  if (expr.type === 'TemplateLiteral') {
    const tokens = expr.quasis.flatMap((quasi) =>
      splitTokens(quasi.value.cooked ?? quasi.value.raw),
    );
    return [tokens];
  }
  if (expr.type === 'ConditionalExpression') {
    return [
      ...extractExpressionBranches(expr.consequent),
      ...extractExpressionBranches(expr.alternate),
    ].slice(0, MAX_BRANCH_COMBINATIONS);
  }
  if (expr.type === 'LogicalExpression') {
    if (expr.operator === '&&') {
      return [...extractExpressionBranches(expr.right), []].slice(0, MAX_BRANCH_COMBINATIONS);
    }
    return [
      ...extractExpressionBranches(expr.left),
      ...extractExpressionBranches(expr.right),
    ].slice(0, MAX_BRANCH_COMBINATIONS);
  }
  if (
    expr.type === 'CallExpression' &&
    expr.callee.type === 'Identifier' &&
    expr.callee.name === 'cn'
  ) {
    let acc: Array<Array<string>> = [[]];
    for (const arg of expr.arguments) {
      if (arg.type === 'SpreadElement') {
        continue;
      }
      acc = combineBranches(acc, extractExpressionBranches(arg));
    }
    return acc;
  }
  return [[]];
};

const findClassNameAttr = (opening: JSXOpeningElementNode): JSXAttributeNode | null => {
  for (const attr of opening.attributes) {
    if (
      attr.type === 'JSXAttribute' &&
      attr.name.type === 'JSXIdentifier' &&
      attr.name.name === 'className'
    ) {
      return attr;
    }
  }
  return null;
};

const extractClassBranches = (attr: JSXAttributeNode | null): Array<Array<string>> => {
  const value = attr?.value ?? null;
  if (value === null) {
    return [[]];
  }
  if (value.type === 'Literal' && typeof value.value === 'string') {
    return [splitTokens(value.value)];
  }
  if (value.type === 'JSXExpressionContainer') {
    return extractExpressionBranches(value.expression);
  }
  return [[]];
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
        const classNameAttr = findClassNameAttr(node);
        if (classNameAttr === null) {
          return;
        }
        const branches = extractClassBranches(classNameAttr);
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
        const classNameAttr = findClassNameAttr(node.openingElement);
        const branches = extractClassBranches(classNameAttr);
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
