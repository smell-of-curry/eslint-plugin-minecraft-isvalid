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
 * Receiver of an `isValid()` call, or null when `expression` is not one.
 * A property read (`entity.isValid`) does not count: some handles expose
 * `isValid` as a method, and the bare function reference is always truthy.
 *
 * @param expression The expression to inspect.
 * @returns the call receiver, or null.
 */
export function getIsValidCallReceiver(
  expression: TSESTree.Expression
): TSESTree.LeftHandSideExpression | null {
  const node = stripExpressionWrappers(expression);
  if (node.type !== AST_NODE_TYPES.CallExpression) return null;
  if (node.arguments.length > 0) return null;
  if (node.callee.type === AST_NODE_TYPES.Super) return null;

  const callee = stripExpressionWrappers(node.callee);
  if (callee.type !== AST_NODE_TYPES.MemberExpression) return null;
  if (!isIsValidMember(callee)) return null;
  return callee.object as TSESTree.LeftHandSideExpression;
}

/**
 * Determines whether a member expression accesses the `isChunkLoaded` member,
 * handling both dotted and computed forms.
 *
 * @param node The member expression to inspect.
 * @returns true if the member being accessed is `isChunkLoaded`.
 */
export function isIsChunkLoadedMember(
  node: TSESTree.MemberExpression
): boolean {
  if (!node.computed && node.property.type === AST_NODE_TYPES.Identifier) {
    return node.property.name === 'isChunkLoaded';
  }

  return (
    node.computed &&
    node.property.type === AST_NODE_TYPES.Literal &&
    node.property.value === 'isChunkLoaded'
  );
}

/**
 * Builds a stable string key for a left-hand-side expression chain, used to
 * match guard targets with later uses (`trainer.dimension`, `loc`, …).
 *
 * @param expression The expression to key.
 * @param getText Source-text lookup for computed property keys.
 * @returns the key, or null when the expression is not a stable chain.
 */
export function getExpressionKey(
  expression: TSESTree.LeftHandSideExpression,
  getText: (node: TSESTree.Node) => string
): string | null {
  const node = stripLeftHandSideWrappers(expression);

  if (node.type === AST_NODE_TYPES.Identifier) return node.name;
  if (node.type === AST_NODE_TYPES.ThisExpression) return 'this';
  if (node.type === AST_NODE_TYPES.Super) return 'super';
  if (node.type !== AST_NODE_TYPES.MemberExpression) return null;

  const objectKey = getExpressionKey(
    node.object as TSESTree.LeftHandSideExpression,
    getText
  );
  if (!objectKey) return null;

  if (node.computed) return `${objectKey}[${getText(node.property)}]`;

  if (node.property.type === AST_NODE_TYPES.Identifier) {
    return `${objectKey}.${node.property.name}`;
  }

  const property = node.property as { type: string; name?: string };
  if (property.type === 'PrivateIdentifier' && property.name) {
    return `${objectKey}.#${property.name}`;
  }

  return null;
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
 * @param node Candidate function node.
 * @returns true if the node is a function-like expression/declaration.
 */
export function isFunctionNode(
  node: TSESTree.Node
): node is
  | TSESTree.ArrowFunctionExpression
  | TSESTree.FunctionExpression
  | TSESTree.FunctionDeclaration {
  return (
    node.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionDeclaration
  );
}

/**
 * Finds the first `await`/`yield` in a subtree, skipping nested function
 * bodies (which have their own async/generator context).
 *
 * @param node The subtree root.
 * @returns the first await/yield node, or null.
 */
export function findFirstAwait(node: TSESTree.Node): TSESTree.Node | null {
  if (
    node.type === AST_NODE_TYPES.AwaitExpression ||
    node.type === AST_NODE_TYPES.YieldExpression
  )
    return node;
  if (isFunctionNode(node)) return null;

  for (const key of Object.keys(node) as (keyof typeof node)[]) {
    if (key === 'parent') continue;
    const value = node[key];
    if (!value || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && 'type' in item) {
          const found = findFirstAwait(item as unknown as TSESTree.Node);
          if (found) return found;
        }
      }
    } else if ('type' in value) {
      const found = findFirstAwait(value as unknown as TSESTree.Node);
      if (found) return found;
    }
  }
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
