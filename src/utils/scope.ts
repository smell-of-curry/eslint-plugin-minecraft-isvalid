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
