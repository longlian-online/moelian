import type { OxlintRule } from './comment-utils.mts';
import { findJsxAttr } from './jsx-class-utils.mts';
import type { JSXOpeningElementNode } from './jsx-class-utils.mts';

const BACKDROP_OVERLAY_OBJECTS = new Set(['Modal', 'AlertDialog', 'Drawer']);
const OVERLAY_COMPONENT_NAME_RE = /^[A-Z][A-Za-z0-9]*(?:Dialog|Modal|Drawer)$/;
const STATE_SETTER_RE = /^set[A-Z]/;

const MESSAGES = {
  coupledOpenState:
    '浮层 {{component}} 的显隐属性禁止直接由数据非空判据派生；请拆出独立布尔开关状态，打开时覆写数据、关闭时仅切 false，避免退场动画期间弹窗内容被抽空坍缩。',
  clearPayloadOnClose:
    '禁止在浮层 {{component}} 的关闭回调中调用 {{setter}}(...) 清空展示数据；关闭时仅将布尔开关置 false，数据留待下次打开时覆写以保活 HeroUI 退场动画。',
};

interface AstRecord {
  type: string;
  [key: string]: unknown;
}

const isAstRecord = (value: unknown): value is AstRecord =>
  value !== null && typeof value === 'object' && typeof Reflect.get(value, 'type') === 'string';

const isFunctionNode = (node: AstRecord): boolean =>
  node.type === 'ArrowFunctionExpression' ||
  node.type === 'FunctionExpression' ||
  node.type === 'FunctionDeclaration';

const unwrapExpression = (value: unknown): AstRecord | null => {
  let current = value;
  while (isAstRecord(current)) {
    if (
      current.type === 'TSAsExpression' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'ParenthesizedExpression' ||
      current.type === 'ChainExpression'
    ) {
      current = current.expression;
      continue;
    }
    return current;
  }
  return null;
};

const getOverlayComponentName = (opening: JSXOpeningElementNode): string | null => {
  if (
    opening.name.type === 'JSXMemberExpression' &&
    opening.name.object.type === 'JSXIdentifier' &&
    BACKDROP_OVERLAY_OBJECTS.has(opening.name.object.name) &&
    opening.name.property.name === 'Backdrop'
  ) {
    return `${opening.name.object.name}.Backdrop`;
  }
  if (
    opening.name.type === 'JSXIdentifier' &&
    (opening.name.name === 'Lightbox' || OVERLAY_COMPONENT_NAME_RE.test(opening.name.name))
  ) {
    return opening.name.name;
  }
  return null;
};

const isNullishNode = (value: unknown): boolean => {
  const node = unwrapExpression(value);
  if (node === null) {
    return false;
  }
  return (
    (node.type === 'Literal' && node.value === null) ||
    (node.type === 'Identifier' && node.name === 'undefined')
  );
};

const extractRootIdentifier = (value: unknown): string | null => {
  let current = unwrapExpression(value);
  while (current !== null) {
    if (current.type === 'Identifier' && typeof current.name === 'string') {
      return current.name;
    }
    if (current.type === 'MemberExpression') {
      current = unwrapExpression(current.object);
      continue;
    }
    return null;
  }
  return null;
};

const extractNullCheckRoot = (value: unknown): string | null => {
  const node = unwrapExpression(value);
  if (node === null) {
    return null;
  }
  if (node.type === 'BinaryExpression' && (node.operator === '!==' || node.operator === '!=')) {
    if (isNullishNode(node.right)) {
      return extractRootIdentifier(node.left) ?? '<expr>';
    }
    if (isNullishNode(node.left)) {
      return extractRootIdentifier(node.right) ?? '<expr>';
    }
  }
  if (
    node.type === 'CallExpression' &&
    isAstRecord(node.callee) &&
    node.callee.type === 'Identifier' &&
    node.callee.name === 'Boolean' &&
    Array.isArray(node.arguments) &&
    node.arguments.length === 1
  ) {
    return extractRootIdentifier(node.arguments[0]) ?? '<expr>';
  }
  if (node.type === 'UnaryExpression' && node.operator === '!') {
    const inner = unwrapExpression(node.argument);
    if (inner?.type === 'UnaryExpression' && inner.operator === '!') {
      return extractRootIdentifier(inner.argument) ?? '<expr>';
    }
  }
  return null;
};

const collectAndParts = (value: unknown, out: Array<AstRecord>): void => {
  const node = unwrapExpression(value);
  if (node === null) {
    return;
  }
  if (node.type === 'LogicalExpression' && node.operator === '&&') {
    collectAndParts(node.left, out);
    collectAndParts(node.right, out);
    return;
  }
  out.push(node);
};

const referencesAnyIdentifier = (value: unknown, names: ReadonlySet<string>): boolean => {
  if (!isAstRecord(value)) {
    return false;
  }
  if (value.type === 'Identifier' && typeof value.name === 'string') {
    return names.has(value.name);
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === 'parent' || key === 'loc' || key === 'range') {
      continue;
    }
    if (Array.isArray(child)) {
      if (child.some((item) => referencesAnyIdentifier(item, names))) {
        return true;
      }
    } else if (referencesAnyIdentifier(child, names)) {
      return true;
    }
  }
  return false;
};

const isCoupledNullCheckOpen = (
  value: unknown,
  resolveLocal: (name: string) => unknown,
  seen: Set<string>,
): boolean => {
  const node = unwrapExpression(value);
  if (node === null) {
    return false;
  }
  if (node.type === 'Identifier' && typeof node.name === 'string') {
    if (seen.has(node.name)) {
      return false;
    }
    const init = resolveLocal(node.name);
    if (init === null || init === undefined) {
      return false;
    }
    seen.add(node.name);
    return isCoupledNullCheckOpen(init, resolveLocal, seen);
  }
  if (extractNullCheckRoot(node) !== null) {
    return true;
  }
  if (node.type === 'LogicalExpression' && node.operator === '&&') {
    const parts: Array<AstRecord> = [];
    collectAndParts(node, parts);
    const checkedRoots = new Set<string>();
    for (const part of parts) {
      const root = extractNullCheckRoot(part);
      if (root !== null) {
        checkedRoots.add(root);
      }
    }
    if (checkedRoots.size === 0) {
      return false;
    }
    return parts.every(
      (part) => extractNullCheckRoot(part) !== null || referencesAnyIdentifier(part, checkedRoots),
    );
  }
  return false;
};

const isEmptyResetArg = (value: unknown): boolean => {
  const node = unwrapExpression(value);
  if (node === null) {
    return false;
  }
  if (node.type === 'Literal') {
    return node.value === null || node.value === '';
  }
  if (node.type === 'Identifier') {
    return node.name === 'undefined';
  }
  if (node.type === 'ArrayExpression' && Array.isArray(node.elements)) {
    return node.elements.length === 0;
  }
  return false;
};

const isClosingCondition = (value: unknown, paramName: string): boolean => {
  const node = unwrapExpression(value);
  if (node === null) {
    return false;
  }
  if (node.type === 'UnaryExpression' && node.operator === '!') {
    const arg = unwrapExpression(node.argument);
    return arg?.type === 'Identifier' && arg.name === paramName;
  }
  if (node.type === 'BinaryExpression' && (node.operator === '===' || node.operator === '==')) {
    const left = unwrapExpression(node.left);
    const right = unwrapExpression(node.right);
    return (
      (left?.type === 'Identifier' &&
        left.name === paramName &&
        right?.type === 'Literal' &&
        right.value === false) ||
      (right?.type === 'Identifier' &&
        right.name === paramName &&
        left?.type === 'Literal' &&
        left.value === false)
    );
  }
  if (node.type === 'LogicalExpression' && node.operator === '&&') {
    return isClosingCondition(node.left, paramName) || isClosingCondition(node.right, paramName);
  }
  return false;
};

const isOpeningCondition = (value: unknown, paramName: string): boolean => {
  const node = unwrapExpression(value);
  if (node === null) {
    return false;
  }
  if (node.type === 'Identifier' && node.name === paramName) {
    return true;
  }
  if (node.type === 'BinaryExpression' && (node.operator === '===' || node.operator === '==')) {
    const left = unwrapExpression(node.left);
    const right = unwrapExpression(node.right);
    return (
      (left?.type === 'Identifier' &&
        left.name === paramName &&
        right?.type === 'Literal' &&
        right.value === true) ||
      (right?.type === 'Identifier' &&
        right.name === paramName &&
        left?.type === 'Literal' &&
        left.value === true)
    );
  }
  return false;
};

interface ResetCallHit {
  node: AstRecord;
  setter: string;
}

const collectPayloadResetCalls = (value: unknown, hits: Array<ResetCallHit>): void => {
  if (!isAstRecord(value) || isFunctionNode(value)) {
    return;
  }
  if (
    value.type === 'CallExpression' &&
    isAstRecord(value.callee) &&
    value.callee.type === 'Identifier' &&
    typeof value.callee.name === 'string' &&
    STATE_SETTER_RE.test(value.callee.name) &&
    Array.isArray(value.arguments) &&
    value.arguments.length >= 1 &&
    isEmptyResetArg(value.arguments[0])
  ) {
    hits.push({ node: value, setter: value.callee.name });
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === 'parent' || key === 'loc' || key === 'range') {
      continue;
    }
    if (Array.isArray(child)) {
      for (const item of child) {
        collectPayloadResetCalls(item, hits);
      }
    } else {
      collectPayloadResetCalls(child, hits);
    }
  }
};

const collectClosingBranchResetCalls = (
  value: unknown,
  paramName: string,
  hits: Array<ResetCallHit>,
): void => {
  if (!isAstRecord(value) || isFunctionNode(value)) {
    return;
  }
  if (value.type === 'IfStatement') {
    if (isClosingCondition(value.test, paramName)) {
      collectPayloadResetCalls(value.consequent, hits);
    } else if (isOpeningCondition(value.test, paramName) && value.alternate !== null) {
      collectPayloadResetCalls(value.alternate, hits);
    }
    collectClosingBranchResetCalls(value.consequent, paramName, hits);
    if (value.alternate !== null) {
      collectClosingBranchResetCalls(value.alternate, paramName, hits);
    }
    return;
  }
  if (value.type === 'ConditionalExpression') {
    if (isClosingCondition(value.test, paramName)) {
      collectPayloadResetCalls(value.consequent, hits);
    } else if (isOpeningCondition(value.test, paramName)) {
      collectPayloadResetCalls(value.alternate, hits);
    }
    return;
  }
  if (value.type === 'LogicalExpression') {
    if (value.operator === '&&' && isClosingCondition(value.left, paramName)) {
      collectPayloadResetCalls(value.right, hits);
      return;
    }
    if (value.operator === '||' && isOpeningCondition(value.left, paramName)) {
      collectPayloadResetCalls(value.right, hits);
      return;
    }
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === 'parent' || key === 'loc' || key === 'range') {
      continue;
    }
    if (Array.isArray(child)) {
      for (const item of child) {
        collectClosingBranchResetCalls(item, paramName, hits);
      }
    } else {
      collectClosingBranchResetCalls(child, paramName, hits);
    }
  }
};

const resolveHandlerFunction = (
  value: unknown,
  resolveLocal: (name: string) => unknown,
): AstRecord | null => {
  const node = unwrapExpression(value);
  if (node === null) {
    return null;
  }
  if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
    return node;
  }
  if (node.type === 'Identifier' && typeof node.name === 'string') {
    const resolved = unwrapExpression(resolveLocal(node.name));
    if (
      resolved !== null &&
      (resolved.type === 'ArrowFunctionExpression' || resolved.type === 'FunctionExpression')
    ) {
      return resolved;
    }
  }
  return null;
};

export const noUnsafeOverlayClose: OxlintRule = {
  meta: {
    docs: {
      description:
        'Require controlled overlays to separate boolean open state from payload state and forbid clearing payload state in close handlers.',
    },
    messages: MESSAGES,
    schema: [],
    type: 'problem',
  },
  create(context) {
    const scopeStack: Array<Map<string, unknown>> = [];

    const pushScope = (): void => {
      scopeStack.push(new Map());
    };
    const popScope = (): void => {
      scopeStack.pop();
    };
    const resolveLocal = (name: string): unknown => {
      for (let i = scopeStack.length - 1; i >= 0; i -= 1) {
        const scope = scopeStack[i];
        if (scope?.has(name)) {
          return scope.get(name);
        }
      }
      return null;
    };

    return {
      Program: pushScope,
      'Program:exit': popScope,
      FunctionDeclaration: pushScope,
      'FunctionDeclaration:exit': popScope,
      FunctionExpression: pushScope,
      'FunctionExpression:exit': popScope,
      ArrowFunctionExpression: pushScope,
      'ArrowFunctionExpression:exit': popScope,
      VariableDeclarator(node) {
        const scope = scopeStack.at(-1);
        if (scope !== undefined && node.id.type === 'Identifier' && node.init !== null) {
          scope.set(node.id.name, node.init);
        }
      },
      JSXOpeningElement(node) {
        const component = getOverlayComponentName(node);
        if (component === null) {
          return;
        }

        const openAttr = findJsxAttr(node, 'isOpen') ?? findJsxAttr(node, 'open');
        if (openAttr?.value?.type === 'JSXExpressionContainer') {
          if (isCoupledNullCheckOpen(openAttr.value.expression, resolveLocal, new Set())) {
            context.report({
              node: openAttr,
              messageId: 'coupledOpenState',
              data: { component },
            });
          }
        }

        const closeAttr = findJsxAttr(node, 'onOpenChange') ?? findJsxAttr(node, 'onClose');
        if (closeAttr?.value?.type !== 'JSXExpressionContainer') {
          return;
        }
        const handler = resolveHandlerFunction(closeAttr.value.expression, resolveLocal);
        if (handler === null) {
          return;
        }

        const hits: Array<ResetCallHit> = [];
        const attrName = closeAttr.name.type === 'JSXIdentifier' ? closeAttr.name.name : '';
        if (attrName === 'onClose') {
          collectPayloadResetCalls(handler.body, hits);
        } else if (Array.isArray(handler.params) && handler.params.length >= 1) {
          const firstParam: unknown = handler.params[0];
          if (
            isAstRecord(firstParam) &&
            firstParam.type === 'Identifier' &&
            typeof firstParam.name === 'string'
          ) {
            collectClosingBranchResetCalls(handler.body, firstParam.name, hits);
          }
        }

        for (const hit of hits) {
          context.report({
            node: closeAttr,
            messageId: 'clearPayloadOnClose',
            data: { component, setter: hit.setter },
          });
        }
      },
    };
  },
};
