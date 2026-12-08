import type { OxlintRule } from './comment-utils.mts';

type RuleVisitor = ReturnType<NonNullable<OxlintRule['create']>>;
export type JSXElementNode = Parameters<NonNullable<RuleVisitor['JSXElement']>>[0];
export type JSXOpeningElementNode = Parameters<NonNullable<RuleVisitor['JSXOpeningElement']>>[0];
export type JSXAttributeNode = Extract<
  JSXOpeningElementNode['attributes'][number],
  { readonly type: 'JSXAttribute' }
>;
type ExpressionNode = Extract<
  NonNullable<JSXAttributeNode['value']>,
  { readonly type: 'JSXExpressionContainer' }
>['expression'];

const MAX_BRANCH_COMBINATIONS = 16;
const WHITESPACE_RE = /\s+/;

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

export const findJsxAttr = (
  opening: JSXOpeningElementNode,
  name: string,
): JSXAttributeNode | null => {
  for (const attr of opening.attributes) {
    if (
      attr.type === 'JSXAttribute' &&
      attr.name.type === 'JSXIdentifier' &&
      attr.name.name === name
    ) {
      return attr;
    }
  }
  return null;
};

export const extractJsxClassBranches = (attr: JSXAttributeNode | null): Array<Array<string>> => {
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
