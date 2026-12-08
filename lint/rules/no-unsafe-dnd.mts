import type { OxlintRule } from './comment-utils.mts';
import { extractJsxClassBranches, findJsxAttr } from './jsx-class-utils.mts';
import type { JSXOpeningElementNode } from './jsx-class-utils.mts';

type RuleVisitor = ReturnType<NonNullable<OxlintRule['create']>>;
type CallExpressionNode = Parameters<NonNullable<RuleVisitor['CallExpression']>>[0];
type VariableDeclaratorNode = Parameters<NonNullable<RuleVisitor['VariableDeclarator']>>[0];

const SORTABLE_HOOK_NAMES = new Set(['useSortableItem', 'useSortable']);
const SORTABLE_PROVIDER_NAMES = new Set(['SortableProvider', 'DragDropProvider']);
const TOUCH_NONE_RE = /^(?:[a-z0-9-]+:)*touch-none$/;

const MESSAGES = {
  conditionalSortableRef:
    '禁止在 Sortable 节点上条件解绑 ref（如 disabled ? undefined : ref）；请始终稳定绑定 ref 并通过 useSortableItem({ disabled }) 控制启停。',
  missingHandleTouchNone:
    '拖拽把手（handleRef）必须声明 touch-none（touch-action: none），防止触控板或触屏被滚动手势抢占导致 pointercancel。',
  sortableMotionLayout:
    '禁止在 Sortable 拖拽节点上挂载 Motion layout 属性，避免与 @dnd-kit 坐标测量及 FLIP 动画互相覆盖。',
  rowGroupedVirtualSortable:
    '禁止在 Sortable 场景下于 getVirtualItems().map 内按行包裹嵌套 .map 子项；跨行拖拽会破坏单父容器拓扑并触发卸载重建。请改为单父容器扁平网格配合 paddingTop/paddingBottom 行窗口裁剪。',
  optimisticSortingForbidden:
    '禁止在 React 应用中引用 OptimisticSortingPlugin；命令式搬运真实 DOM 节点会破坏 React Reconciler 父子拓扑并引发 removeChild 崩溃。',
};

const isAstRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

const expressionReferencesAny = (node: unknown, names: ReadonlySet<string>): boolean => {
  if (!isAstRecord(node)) {
    return false;
  }
  if (node['type'] === 'Identifier' && typeof node['name'] === 'string') {
    return names.has(node['name']);
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') {
      continue;
    }
    if (Array.isArray(value)) {
      if (value.some((item) => expressionReferencesAny(item, names))) {
        return true;
      }
    } else if (expressionReferencesAny(value, names)) {
      return true;
    }
  }
  return false;
};

const containsNestedMapCall = (node: unknown): boolean => {
  if (!isAstRecord(node)) {
    return false;
  }
  if (node['type'] === 'CallExpression' && isAstRecord(node['callee'])) {
    const callee = node['callee'];
    if (
      callee['type'] === 'MemberExpression' &&
      isAstRecord(callee['property']) &&
      callee['property']['type'] === 'Identifier' &&
      callee['property']['name'] === 'map'
    ) {
      return true;
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') {
      continue;
    }
    if (Array.isArray(value)) {
      if (value.some((item) => containsNestedMapCall(item))) {
        return true;
      }
    } else if (containsNestedMapCall(value)) {
      return true;
    }
  }
  return false;
};

const collectTrackedRefsFromDeclarator = (
  node: VariableDeclaratorNode,
  sortableRefNames: Set<string>,
  handleRefNames: Set<string>,
): void => {
  const { init, id } = node;
  if (init === null) {
    return;
  }

  if (
    init.type === 'CallExpression' &&
    init.callee.type === 'Identifier' &&
    SORTABLE_HOOK_NAMES.has(init.callee.name) &&
    id.type === 'ObjectPattern'
  ) {
    for (const prop of id.properties) {
      if (prop.type !== 'Property' || prop.key.type !== 'Identifier') {
        continue;
      }
      const targetName =
        prop.value.type === 'Identifier'
          ? prop.value.name
          : prop.value.type === 'AssignmentPattern' && prop.value.left.type === 'Identifier'
            ? prop.value.left.name
            : null;
      if (targetName === null) {
        continue;
      }
      if (prop.key.name === 'ref') {
        sortableRefNames.add(targetName);
      } else if (prop.key.name === 'handleRef') {
        handleRefNames.add(targetName);
      }
    }
    return;
  }

  if (
    id.type === 'Identifier' &&
    (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')
  ) {
    if (expressionReferencesAny(init.body, sortableRefNames)) {
      sortableRefNames.add(id.name);
    }
    if (expressionReferencesAny(init.body, handleRefNames)) {
      handleRefNames.add(id.name);
    }
  }
};

const isVirtualItemsMapCall = (node: CallExpressionNode): boolean => {
  if (
    node.callee.type !== 'MemberExpression' ||
    node.callee.property.type !== 'Identifier' ||
    node.callee.property.name !== 'map'
  ) {
    return false;
  }
  const target = node.callee.object;
  return (
    target.type === 'CallExpression' &&
    target.callee.type === 'MemberExpression' &&
    target.callee.property.type === 'Identifier' &&
    target.callee.property.name === 'getVirtualItems'
  );
};

export const noUnsafeDnd: OxlintRule = {
  meta: {
    docs: {
      description:
        'Enforce React-owned DnD invariants: disallow OptimisticSortingPlugin, conditional sortable refs, handleRef without touch-none, Motion layout on sortable items, and row-grouped virtualized sortable lists.',
    },
    messages: MESSAGES,
    schema: [],
    type: 'problem',
  },
  create(context) {
    const sortableRefNames = new Set<string>();
    const handleRefNames = new Set<string>();
    const importSpecifierIds = new WeakSet<object>();
    const pendingVirtualMaps: Array<CallExpressionNode> = [];
    const pendingOpeningElements: Array<JSXOpeningElementNode> = [];
    let fileUsesSortable = false;

    return {
      ImportSpecifier(node) {
        importSpecifierIds.add(node.imported);
        importSpecifierIds.add(node.local);
        if (node.imported.type !== 'Identifier') {
          return;
        }
        if (node.imported.name === 'OptimisticSortingPlugin') {
          context.report({
            node,
            messageId: 'optimisticSortingForbidden',
          });
        }
        if (
          SORTABLE_HOOK_NAMES.has(node.imported.name) ||
          SORTABLE_PROVIDER_NAMES.has(node.imported.name)
        ) {
          fileUsesSortable = true;
        }
      },
      Identifier(node) {
        if (node.name === 'OptimisticSortingPlugin' && !importSpecifierIds.has(node)) {
          context.report({
            node,
            messageId: 'optimisticSortingForbidden',
          });
        }
      },
      VariableDeclarator(node) {
        if (
          node.init?.type === 'CallExpression' &&
          node.init.callee.type === 'Identifier' &&
          SORTABLE_HOOK_NAMES.has(node.init.callee.name)
        ) {
          fileUsesSortable = true;
        }
        collectTrackedRefsFromDeclarator(node, sortableRefNames, handleRefNames);
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && SORTABLE_HOOK_NAMES.has(node.callee.name)) {
          fileUsesSortable = true;
        }
        if (isVirtualItemsMapCall(node)) {
          pendingVirtualMaps.push(node);
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type === 'JSXIdentifier' && SORTABLE_PROVIDER_NAMES.has(node.name.name)) {
          fileUsesSortable = true;
        }
        pendingOpeningElements.push(node);
      },
      'Program:exit'() {
        const allSortableRefs = new Set([...sortableRefNames, ...handleRefNames]);

        for (const opening of pendingOpeningElements) {
          const refAttr = findJsxAttr(opening, 'ref');
          if (refAttr === null || refAttr.value?.type !== 'JSXExpressionContainer') {
            continue;
          }
          const refExpr = refAttr.value.expression;

          if (
            (refExpr.type === 'ConditionalExpression' || refExpr.type === 'LogicalExpression') &&
            expressionReferencesAny(refExpr, allSortableRefs)
          ) {
            context.report({
              node: refAttr,
              messageId: 'conditionalSortableRef',
            });
          }

          const bindsHandleRef = refExpr.type === 'Identifier' && handleRefNames.has(refExpr.name);
          if (bindsHandleRef) {
            const classAttr = findJsxAttr(opening, 'className');
            const branches = extractJsxClassBranches(classAttr);
            const allHaveTouchNone = branches.every((tokens) =>
              tokens.some((token) => TOUCH_NONE_RE.test(token)),
            );
            if (!allHaveTouchNone) {
              context.report({
                node: classAttr ?? opening,
                messageId: 'missingHandleTouchNone',
              });
            }
          }

          const bindsSortableRef = expressionReferencesAny(refExpr, sortableRefNames);
          if (bindsSortableRef) {
            const layoutAttr = findJsxAttr(opening, 'layout');
            if (layoutAttr !== null) {
              context.report({
                node: layoutAttr,
                messageId: 'sortableMotionLayout',
              });
            }
          }
        }

        if (fileUsesSortable) {
          for (const callNode of pendingVirtualMaps) {
            const callback = callNode.arguments[0];
            if (
              callback !== undefined &&
              (callback.type === 'ArrowFunctionExpression' ||
                callback.type === 'FunctionExpression') &&
              containsNestedMapCall(callback.body)
            ) {
              context.report({
                node: callNode,
                messageId: 'rowGroupedVirtualSortable',
              });
            }
          }
        }
      },
    };
  },
};
