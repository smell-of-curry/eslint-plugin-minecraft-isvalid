import { AST_NODE_TYPES, type TSESTree } from '@typescript-eslint/utils';
import type * as ts from 'typescript';

import {
  type TypeAwareServices,
  typeOrMembersHavePrevalidatedBrand,
} from './types';

/**
 * Checks whether the given function node is a callback argument whose
 * corresponding parameter type is a function that receives a pre-validated
 * reference (e.g. `ValidPlayer`) or an object whose properties include
 * pre-validated references (e.g. `ValidEventCallback<T>`).
 *
 * @param node The candidate callback node.
 * @param services Type-aware parser services.
 * @param checker The TypeScript type checker.
 * @returns true if the callback receives pre-validated references.
 */
export function isPrevalidatedCallbackNode(
  node: TSESTree.Node,
  services: TypeAwareServices,
  checker: ts.TypeChecker
): boolean {
  const parent = node.parent;
  if (!parent || parent.type !== AST_NODE_TYPES.CallExpression) return false;

  const argIndex = parent.arguments.findIndex(a => a === node);
  if (argIndex === -1) return false;

  const tsCallee = services.esTreeNodeToTSNodeMap.get(
    parent.callee as never
  ) as ts.Node | undefined;
  if (!tsCallee) return false;

  const tsNode = services.esTreeNodeToTSNodeMap.get(node as never) as
    | ts.Node
    | undefined;
  if (tsNode) {
    const rawContextualType = checker.getContextualType(
      tsNode as ts.Expression
    );
    if (rawContextualType) {
      const contextualType = checker.getNonNullableType(rawContextualType);
      if (callbackTypeHasPrevalidatedParams(contextualType, checker, tsCallee))
        return true;
    }
  }

  const calleeType = checker.getTypeAtLocation(tsCallee);

  for (const sig of calleeType.getCallSignatures()) {
    const params = sig.getParameters();
    if (argIndex >= params.length) continue;

    const paramType = checker.getNonNullableType(
      checker.getTypeOfSymbolAtLocation(params[argIndex], tsCallee)
    );

    if (callbackTypeHasPrevalidatedParams(paramType, checker, tsCallee))
      return true;
  }

  if (
    node.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionExpression
  ) {
    for (const param of (node as TSESTree.ArrowFunctionExpression).params) {
      const tsParam = services.esTreeNodeToTSNodeMap.get(param as never) as
        | ts.Node
        | undefined;
      if (!tsParam) continue;
      const paramType = checker.getTypeAtLocation(tsParam);
      if (typeOrMembersHavePrevalidatedBrand(paramType, checker, tsParam))
        return true;
    }
  }

  return false;
}

/**
 * Determines whether a (possibly union) callback type has any call signature
 * whose parameters carry pre-validated reference brands.
 *
 * @param type The callback type to inspect.
 * @param checker The TypeScript type checker.
 * @param contextNode The node used to resolve parameter symbol types.
 * @returns true if any signature receives pre-validated references.
 */
function callbackTypeHasPrevalidatedParams(
  type: ts.Type,
  checker: ts.TypeChecker,
  contextNode: ts.Node
): boolean {
  const sigs = type.getCallSignatures();
  if (!sigs.length && type.isUnion()) {
    for (const member of type.types) {
      if (callbackTypeHasPrevalidatedParams(member, checker, contextNode))
        return true;
    }
    return false;
  }
  for (const cbSig of sigs) {
    for (const cbParam of cbSig.getParameters()) {
      // Prefer symbol typing at the call site so generic aliases like
      // `ValidEventCallback<T>` keep their instantiated Valid* members.
      // `getTypeAtLocation(decl)` on the alias parameter stays generic and
      // misses the brand.
      const cbParamType = checker.getTypeOfSymbolAtLocation(
        cbParam,
        contextNode
      );
      if (typeOrMembersHavePrevalidatedBrand(cbParamType, checker, contextNode))
        return true;
    }
  }
  return false;
}
