import { AST_NODE_TYPES, type TSESTree } from '@typescript-eslint/utils';

/**
 * Determines whether a member expression accesses the `isValid` member,
 * handling both dotted (`x.isValid`) and computed (`x['isValid']`) forms.
 *
 * @param node The member expression to inspect.
 * @returns true if the member being accessed is `isValid`.
 */
export function isIsValidMember(node: TSESTree.MemberExpression): boolean {
  if (!node.computed && node.property.type === AST_NODE_TYPES.Identifier) {
    return node.property.name === 'isValid';
  }

  return (
    node.computed &&
    node.property.type === AST_NODE_TYPES.Literal &&
    node.property.value === 'isValid'
  );
}

/**
 * Strips transparent expression wrappers (non-null assertions, `as`/`satisfies`
 * casts and optional-chaining `ChainExpression`s) to reach the underlying
 * expression.
 *
 * @param expression The expression to unwrap.
 * @returns the innermost wrapped expression.
 */
export function stripExpressionWrappers(
  expression: TSESTree.Expression
): TSESTree.Expression {
  let current: TSESTree.Expression = expression;

  for (;;) {
    if (
      current.type === AST_NODE_TYPES.TSNonNullExpression ||
      current.type === AST_NODE_TYPES.TSAsExpression ||
      current.type === AST_NODE_TYPES.TSSatisfiesExpression
    ) {
      current = current.expression;
      continue;
    }

    if (current.type === AST_NODE_TYPES.ChainExpression) {
      current = current.expression as TSESTree.Expression;
      continue;
    }

    break;
  }

  return current;
}

/**
 * {@link stripExpressionWrappers} specialized for left-hand-side expressions.
 *
 * @param expression The left-hand-side expression to unwrap.
 * @returns the innermost wrapped left-hand-side expression.
 */
export function stripLeftHandSideWrappers(
  expression: TSESTree.LeftHandSideExpression
): TSESTree.LeftHandSideExpression {
  return stripExpressionWrappers(expression) as TSESTree.LeftHandSideExpression;
}

/**
 * Walks down a (possibly chained) member expression to find the root
 * identifier the access ultimately starts from.
 *
 * @param node The left-hand-side expression to inspect.
 * @returns the root identifier, or null if the chain does not start at one.
 */
export function getRootIdentifier(
  node: TSESTree.LeftHandSideExpression
): TSESTree.Identifier | null {
  let current: TSESTree.Expression = stripExpressionWrappers(node);
  while (current.type === AST_NODE_TYPES.MemberExpression) {
    current = stripExpressionWrappers(current.object);
  }
  if (current.type === AST_NODE_TYPES.Identifier) return current;
  return null;
}

/**
 * Recursively determines whether a subtree contains an `await` or `yield`
 * expression, without descending into nested function boundaries (which have
 * their own async/generator context).
 *
 * @param node The AST node to inspect.
 * @returns true if an `await` or `yield` appears anywhere in the subtree.
 */
export function subtreeContainsAwait(node: TSESTree.Node): boolean {
  if (
    node.type === AST_NODE_TYPES.AwaitExpression ||
    node.type === AST_NODE_TYPES.YieldExpression
  )
    return true;
  if (
    node.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionDeclaration
  )
    return false;

  for (const key of Object.keys(node) as (keyof typeof node)[]) {
    if (key === 'parent') continue;
    const value = node[key];
    if (value && typeof value === 'object') {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (
            item &&
            typeof item === 'object' &&
            'type' in item &&
            subtreeContainsAwait(item as unknown as TSESTree.Node)
          )
            return true;
        }
      } else if ('type' in value) {
        if (subtreeContainsAwait(value as unknown as TSESTree.Node))
          return true;
      }
    }
  }

  return false;
}
