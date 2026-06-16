import {
  AST_NODE_TYPES,
  type TSESLint,
  type TSESTree,
} from '@typescript-eslint/utils';
import type * as ts from 'typescript';

import { subtreeContainsAwait } from './ast';
import { isPrevalidatedCallbackNode } from './callbacks';
import { SYNC_CALLBACK_METHODS } from './constants';
import type { TypeAwareServices } from './types';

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
 * Like {@link isOnlyThroughSyncCallbacks}, but also treats callbacks whose
 * parameter type includes a pre-validated reference as safe boundaries.
 *
 * @param identifier The identifier reference to inspect.
 * @param sourceCode The source code, used to resolve scopes.
 * @param services Type-aware parser services.
 * @param checker The TypeScript type checker.
 * @returns true if the reference is only reached through safe callbacks.
 */
export function isOnlyThroughSafeCallbacks(
  identifier: TSESTree.Identifier,
  sourceCode: SourceCode,
  services: TypeAwareServices,
  checker: ts.TypeChecker
): boolean {
  const accessScope = sourceCode.getScope(identifier);
  const declScope = findDeclaringScope(accessScope, identifier.name);
  if (!declScope) return false;

  const declFunctionScope = getNearestFunctionScope(declScope);
  let current = getNearestFunctionScope(accessScope);

  while (current && current !== declFunctionScope) {
    const block = current.block;
    if (isPrevalidatedCallbackNode(block, services, checker)) return true;
    if (!isSyncCallbackNode(block)) {
      if (!current.upper) return false;
      current = getNearestFunctionScope(current.upper);
      continue;
    }
    if (!current.upper) return false;
    current = getNearestFunctionScope(current.upper);
  }

  return true;
}

/**
 * Determines whether an identifier is the loop variable of a `for...of` loop
 * whose body contains an `await` (so the reference may be invalidated between
 * iterations).
 *
 * @param identifier The identifier reference to inspect.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns true if the identifier is a for-of variable in an awaiting loop.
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
