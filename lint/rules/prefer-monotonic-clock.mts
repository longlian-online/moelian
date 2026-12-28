import type { OxlintRule } from './comment-utils.mts';

const CONSTANT_NAME_RE = /^[A-Z][A-Z0-9_]*$/;
const COMPARISON_OPS = new Set(['<', '<=', '>', '>=']);

const MESSAGES = {
  elapsedSubtraction:
    '耗时或倒计时差值禁止使用 Date.now()（受系统校时/NTP 跳变影响）；请改用单调时钟 performance.now()。',
  monotonicDeadline:
    '进程内相对超时或缓存过期比较禁止使用 Date.now()；请改用单调时钟 performance.now()。',
};

interface AstRecord {
  type: string;
  [key: string]: unknown;
}

const isAstRecord = (value: unknown): value is AstRecord =>
  value !== null && typeof value === 'object' && typeof Reflect.get(value, 'type') === 'string';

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

const isDateNowCall = (value: unknown): boolean => {
  const node = unwrapExpression(value);
  if (
    node?.type !== 'CallExpression' ||
    !Array.isArray(node.arguments) ||
    node.arguments.length !== 0
  ) {
    return false;
  }
  const callee = unwrapExpression(node.callee);
  if (callee?.type !== 'MemberExpression' || callee.computed === true) {
    return false;
  }
  const obj = unwrapExpression(callee.object);
  const prop = unwrapExpression(callee.property);
  return (
    obj?.type === 'Identifier' &&
    obj.name === 'Date' &&
    prop?.type === 'Identifier' &&
    prop.name === 'now'
  );
};

// 允许 `Date.now() - 3_600_000` 或 `Date.now() - 2 * DAY_MS` 这类历史墙钟截断点计算。
const isConstantDurationExpr = (value: unknown): boolean => {
  const node = unwrapExpression(value);
  if (node === null) {
    return false;
  }
  if (node.type === 'Literal' && typeof node.value === 'number') {
    return true;
  }
  if (
    node.type === 'Identifier' &&
    typeof node.name === 'string' &&
    CONSTANT_NAME_RE.test(node.name)
  ) {
    return true;
  }
  if (node.type === 'UnaryExpression' && (node.operator === '+' || node.operator === '-')) {
    return isConstantDurationExpr(node.argument);
  }
  if (
    node.type === 'BinaryExpression' &&
    (node.operator === '*' ||
      node.operator === '/' ||
      node.operator === '+' ||
      node.operator === '-')
  ) {
    return isConstantDurationExpr(node.left) && isConstantDurationExpr(node.right);
  }
  return false;
};

const isDateNowPlusExpr = (value: unknown): boolean => {
  const node = unwrapExpression(value);
  if (node?.type !== 'BinaryExpression' || node.operator !== '+') {
    return false;
  }
  return isDateNowCall(node.left) || isDateNowCall(node.right);
};

const getTargetKey = (value: unknown): string | null => {
  const node = unwrapExpression(value);
  if (node === null) {
    return null;
  }
  if (node.type === 'Identifier' && typeof node.name === 'string') {
    return node.name;
  }
  if (node.type === 'MemberExpression' && node.computed !== true) {
    const objKey = getTargetKey(node.object);
    const prop = unwrapExpression(node.property);
    if (objKey !== null && prop?.type === 'Identifier' && typeof prop.name === 'string') {
      return `${objKey}.${prop.name}`;
    }
  }
  return null;
};

const isInsideNewDate = (node: unknown): boolean => {
  let current = isAstRecord(node) ? node.parent : undefined;
  while (isAstRecord(current)) {
    if (current.type === 'NewExpression') {
      const callee = unwrapExpression(current.callee);
      if (callee?.type === 'Identifier' && callee.name === 'Date') {
        return true;
      }
    }
    if (
      current.type === 'FunctionDeclaration' ||
      current.type === 'FunctionExpression' ||
      current.type === 'ArrowFunctionExpression' ||
      current.type === 'Program'
    ) {
      return false;
    }
    current = current.parent;
  }
  return false;
};

export const preferMonotonicClock: OxlintRule = {
  meta: {
    docs: {
      description:
        'Prefer performance.now() over Date.now() for elapsed durations, countdowns, and relative deadlines.',
    },
    messages: MESSAGES,
    schema: [],
    type: 'problem',
  },
  create(context) {
    const dateNowTargets = new Set<string>();
    const deadlineTargets = new Set<string>();

    const recordBinding = (target: unknown, value: unknown): void => {
      const key = getTargetKey(target);
      if (key === null) {
        return;
      }
      if (isDateNowCall(value)) {
        dateNowTargets.add(key);
        return;
      }
      if (isDateNowPlusExpr(value)) {
        deadlineTargets.add(key);
      }
    };

    const isDateNowValue = (value: unknown): boolean => {
      if (isDateNowCall(value)) {
        return true;
      }
      const key = getTargetKey(value);
      return key !== null && dateNowTargets.has(key);
    };

    const isDeadlineValue = (value: unknown): boolean => {
      const key = getTargetKey(value);
      return key !== null && deadlineTargets.has(key);
    };

    return {
      VariableDeclarator(node) {
        if (node.init !== null) {
          recordBinding(node.id, node.init);
        }
      },
      AssignmentExpression(node) {
        if (node.operator === '=') {
          recordBinding(node.left, node.right);
        }
      },
      BinaryExpression(node) {
        if (isInsideNewDate(node)) {
          return;
        }

        if (node.operator === '-') {
          const leftIsDirectNow = isDateNowCall(node.left);
          const rightIsDirectNow = isDateNowCall(node.right);
          const bothTrackedNow = isDateNowValue(node.left) && isDateNowValue(node.right);
          const trackedDeadlineSub =
            (isDeadlineValue(node.left) && isDateNowValue(node.right)) ||
            (isDateNowValue(node.left) && isDeadlineValue(node.right));

          if (
            (leftIsDirectNow && !isConstantDurationExpr(node.right)) ||
            (rightIsDirectNow && !isConstantDurationExpr(node.left)) ||
            bothTrackedNow ||
            trackedDeadlineSub
          ) {
            context.report({
              node,
              messageId: 'elapsedSubtraction',
            });
          }
          return;
        }

        if (COMPARISON_OPS.has(node.operator)) {
          if (
            (isDateNowValue(node.left) && isDeadlineValue(node.right)) ||
            (isDeadlineValue(node.left) && isDateNowValue(node.right))
          ) {
            context.report({
              node,
              messageId: 'monotonicDeadline',
            });
          }
        }
      },
    };
  },
};
