import {
  AST_NODE_TYPES,
  type TSESLint,
  type TSESTree,
} from '@typescript-eslint/utils';

import { subtreeContainsAwait } from './ast';
import { SYNC_CALLBACK_METHODS } from './constants';

type Scope = TSESLint.Scope.Scope;
type SourceCode = Readonly<TSESLint.SourceCode>;

/**
 * Walks up the scope chain to the nearest enclosing function scope.
 *
 * @param scope The scope to start from.
 * @returns the nearest function scope, or null if there is none.
 */
export function getNearestFunctionScope(scope: Scope | null): Scope | null {
  let current = scope;
  while (current) {
    if (current.type === 'function') return current;
    current = current.upper;
  }
  return null;
}

/**
 * Determines whether an identifier reference resolves to a binding declared in
 * a different (outer) function scope than where it is being used.
 *
 * @param identifier The identifier reference to inspect.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns true if the binding comes from an outer function scope.
 */
export function isFromOuterFunctionScope(
  identifier: TSESTree.Identifier,
  sourceCode: SourceCode
): boolean {
  const accessScope = sourceCode.getScope(identifier);
  let searchScope: Scope | null = accessScope;

  while (searchScope) {
    const found = searchScope.set.get(identifier.name);
    if (found) {
      return (
        getNearestFunctionScope(accessScope) !==
        getNearestFunctionScope(found.scope)
      );
    }
    searchScope = searchScope.upper;
  }

  return false;
}

/**
 * Determines whether a function node is the callback argument of a synchronous
 * array/iterator method (see {@link SYNC_CALLBACK_METHODS}).
 *
 * @param node The function node to inspect.
 * @returns true if the node is a synchronous callback.
 */
export function isSyncCallbackNode(node: TSESTree.Node): boolean {
  const parent = node.parent;
  if (!parent || parent.type !== AST_NODE_TYPES.CallExpression) return false;
  const callee = parent.callee;
  if (callee.type !== AST_NODE_TYPES.MemberExpression) return false;
  if (callee.property.type !== AST_NODE_TYPES.Identifier) return false;
  return SYNC_CALLBACK_METHODS.has(callee.property.name);
}

/**
 * Determines whether every function boundary between an identifier's use and
 * its declaration is a synchronous callback, meaning the reference never leaves
 * the synchronous execution of its declaration.
 *
 * @param identifier The identifier reference to inspect.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns true if the reference is only reached through sync callbacks.
 */
export function isOnlyThroughSyncCallbacks(
  identifier: TSESTree.Identifier,
  sourceCode: SourceCode
): boolean {
  const accessScope = sourceCode.getScope(identifier);
  const declScope = findDeclaringScope(accessScope, identifier.name);
  if (!declScope) return false;

  const declFunctionScope = getNearestFunctionScope(declScope);
  let current = getNearestFunctionScope(accessScope);

  while (current && current !== declFunctionScope) {
    if (!isSyncCallbackNode(current.block)) return false;
    if (!current.upper) return false;
    current = getNearestFunctionScope(current.upper);
  }

  return true;
}

/**
 * Whether an outer capture is only reached through safe (synchronous)
 * callback boundaries.
 *
 * Pre-validated event callbacks make their *parameters* known-valid at the
 * binding site; they do **not** make outer captured handles safe. Deferred
 * callbacks (`system.run`, `Promise.then`, event handlers that close over an
 * outer handle, …) are never safe boundaries for captures.
 *
 * @param identifier The identifier reference to inspect.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns true if the reference is only reached through sync callbacks.
 */
export function isOnlyThroughSafeCallbacks(
  identifier: TSESTree.Identifier,
  sourceCode: SourceCode
): boolean {
  return isOnlyThroughSyncCallbacks(identifier, sourceCode);
}

/**
 * Determines whether an identifier is the loop variable of a `for...of` loop
 * whose body contains an `await`/`yield` (so the reference may be invalidated
 * between iterations).
 *
 * @param identifier The identifier reference to inspect.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns true if the identifier is a for-of variable in an awaiting/yielding loop.
 */
export function isForOfVariableInLoopWithAwait(
  identifier: TSESTree.Identifier,
  sourceCode: SourceCode
): boolean {
  const scope = sourceCode.getScope(identifier);
  let search: Scope | null = scope;

  while (search) {
    const found = search.set.get(identifier.name);
    if (found && found.defs.length === 1) {
      const defNode = found.defs[0].node;
      const varDecl = defNode.parent;
      if (!varDecl || varDecl.type !== AST_NODE_TYPES.VariableDeclaration)
        return false;

      const forOf = varDecl.parent;
      if (!forOf || forOf.type !== AST_NODE_TYPES.ForOfStatement) return false;

      return subtreeContainsAwait(forOf.body);
    }
    search = search.upper;
  }

  return false;
}

/**
 * Resolves a call's callee identifier to a function declared in the same file:
 * a function declaration, or a variable bound to an arrow/function expression.
 * Imported bindings, member calls, and parameters resolve to null.
 *
 * @param callee The callee expression of a call.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns the function node, or null when the callee is not a same-file function.
 */
export function resolveSameFileFunction(
  callee: TSESTree.Node,
  sourceCode: SourceCode
):
  | TSESTree.FunctionDeclaration
  | TSESTree.FunctionExpression
  | TSESTree.ArrowFunctionExpression
  | null {
  if (callee.type !== AST_NODE_TYPES.Identifier) return null;

  let search: Scope | null = sourceCode.getScope(callee);
  while (search) {
    const variable = search.set.get(callee.name);
    if (variable) {
      for (const def of variable.defs) {
        if (def.node.type === AST_NODE_TYPES.FunctionDeclaration)
          return def.node;
        if (
          def.node.type === AST_NODE_TYPES.VariableDeclarator &&
          def.node.init &&
          (def.node.init.type === AST_NODE_TYPES.FunctionExpression ||
            def.node.init.type === AST_NODE_TYPES.ArrowFunctionExpression)
        )
          return def.node.init;
      }
      return null;
    }
    search = search.upper;
  }
  return null;
}

const AWAITING_LOOP_TYPES = new Set<TSESTree.Node['type']>([
  AST_NODE_TYPES.ForStatement,
  AST_NODE_TYPES.ForInStatement,
  AST_NODE_TYPES.ForOfStatement,
  AST_NODE_TYPES.WhileStatement,
  AST_NODE_TYPES.DoWhileStatement,
]);

/**
 * Whether `node` is `ancestor` or is nested inside it.
 *
 * @param node The node to test.
 * @param ancestor The potential ancestor.
 * @returns true if `node` is within `ancestor`.
 */
function isNodeInside(node: TSESTree.Node, ancestor: TSESTree.Node): boolean {
  let current: TSESTree.Node | undefined = node;
  while (current) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

/**
 * Whether a loop body can suspend (`await`/`yield`, or `for await`) so a
 * handle that was valid on one pass may be dead on the next.
 *
 * @param loop The loop node.
 * @returns true if a later iteration can observe a prior await/yield.
 */
function loopCarriesInvalidation(loop: TSESTree.Node): boolean {
  if (loop.type === AST_NODE_TYPES.ForOfStatement && loop.await) return true;
  if (
    loop.type === AST_NODE_TYPES.ForStatement ||
    loop.type === AST_NODE_TYPES.ForInStatement ||
    loop.type === AST_NODE_TYPES.ForOfStatement ||
    loop.type === AST_NODE_TYPES.WhileStatement ||
    loop.type === AST_NODE_TYPES.DoWhileStatement
  ) {
    return subtreeContainsAwait(loop.body);
  }
  return false;
}

/**
 * Whether `use` sits in the part of `loop` that runs again after an await
 * (body, test, update). A `for` initializer and a `for-of` iterable run once.
 *
 * @param use The reference being checked.
 * @param loop The enclosing loop.
 * @returns true if the use is not in the repeated region.
 */
function isOutsideRepeatedLoopRegion(
  use: TSESTree.Node,
  loop: TSESTree.Node
): boolean {
  if (
    loop.type === AST_NODE_TYPES.ForStatement &&
    loop.init &&
    isNodeInside(use, loop.init)
  ) {
    return true;
  }
  if (
    (loop.type === AST_NODE_TYPES.ForOfStatement ||
      loop.type === AST_NODE_TYPES.ForInStatement) &&
    (isNodeInside(use, loop.left) || isNodeInside(use, loop.right))
  ) {
    return true;
  }
  return false;
}

/**
 * Whether `identifier`'s binding is created inside `loop` on each iteration
 * (a `const` in the body), as opposed to a parameter, outer local, or the
 * loop variable itself.
 *
 * @param identifier The reference to inspect.
 * @param loop The enclosing loop.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns true if the binding is fresh inside the loop body.
 */
function isBindingDeclaredInsideLoop(
  identifier: TSESTree.Identifier,
  loop: TSESTree.Node,
  sourceCode: SourceCode
): boolean {
  const declared = findDeclaringScope(
    sourceCode.getScope(identifier),
    identifier.name
  );
  if (!declared) return false;
  if (declared.block === loop) return false;
  return isNodeInside(declared.block, loop);
}

/**
 * Innermost `for` / `while` / `for-of` / `for-in` (including `for await`)
 * whose body awaits or yields, when `identifier` is a binding that lives
 * across that loop's iterations. An `await` later in the body invalidates
 * the handle at the top of the next pass. Bindings declared inside the body
 * are not carried. The walk stops at the enclosing function.
 *
 * @param identifier The reference to inspect.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns the carrying loop, or null when the use is not loop-carried.
 */
export function getInnermostCarryingLoop(
  identifier: TSESTree.Identifier,
  sourceCode: SourceCode
): TSESTree.Node | null {
  let current: TSESTree.Node | undefined = identifier.parent ?? undefined;
  while (current) {
    if (
      current.type === AST_NODE_TYPES.ArrowFunctionExpression ||
      current.type === AST_NODE_TYPES.FunctionExpression ||
      current.type === AST_NODE_TYPES.FunctionDeclaration
    ) {
      return null;
    }
    if (
      AWAITING_LOOP_TYPES.has(current.type) &&
      loopCarriesInvalidation(current) &&
      !isOutsideRepeatedLoopRegion(identifier, current) &&
      !isBindingDeclaredInsideLoop(identifier, current, sourceCode)
    ) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

/**
 * Whether {@link getInnermostCarryingLoop} finds a loop for `identifier`.
 *
 * @param identifier The reference to inspect.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns true if an earlier iteration's await/yield can have invalidated it.
 */
export function isLoopCarriedAcrossAwait(
  identifier: TSESTree.Identifier,
  sourceCode: SourceCode
): boolean {
  return getInnermostCarryingLoop(identifier, sourceCode) !== null;
}

/**
 * Finds the nearest scope (walking upward) that declares the given name.
 *
 * @param accessScope The scope to start searching from.
 * @param name The binding name to look for.
 * @returns the declaring scope, or null if the name is not found.
 */
function findDeclaringScope(accessScope: Scope, name: string): Scope | null {
  let search: Scope | null = accessScope;
  while (search) {
    if (search.set.has(name)) return search;
    search = search.upper;
  }
  return null;
}
