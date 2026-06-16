import type {
  ParserServicesWithTypeInformation,
  TSESTree,
} from '@typescript-eslint/utils';
import type * as ts from 'typescript';

import { stripLeftHandSideWrappers } from './ast';
import { VALID_REFERENCE_BRAND } from './constants';

/** Parser services guaranteed to carry full type information. */
export type TypeAwareServices = ParserServicesWithTypeInformation;

/**
 * Resolves the TypeScript type of an ESTree left-hand-side expression.
 *
 * @param node The expression to resolve.
 * @param services Type-aware parser services.
 * @param checker The TypeScript type checker.
 * @returns the resolved type, or null if the node has no backing TS node.
 */
export function getTypeOfNode(
  node: TSESTree.LeftHandSideExpression,
  services: TypeAwareServices,
  checker: ts.TypeChecker
): ts.Type | null {
  const normalized = stripLeftHandSideWrappers(node);
  const tsNode = services.esTreeNodeToTSNodeMap.get(normalized as never) as
    | ts.Node
    | undefined;
  if (!tsNode) return null;

  return checker.getTypeAtLocation(tsNode);
}

/**
 * Determines whether a type (or any constituent of a union/intersection)
 * carries the {@link VALID_REFERENCE_BRAND} marker.
 *
 * @param type The type to inspect.
 * @returns true if the type is branded as a validated reference.
 */
export function typeHasPrevalidatedBrand(type: ts.Type): boolean {
  if (type.getProperties().some(s => s.getName() === VALID_REFERENCE_BRAND))
    return true;
  if (!('types' in type) || !Array.isArray(type.types)) return false;
  return (type.types as ts.Type[]).some(t => typeHasPrevalidatedBrand(t));
}

/**
 * Determines whether a type is branded, or has any member property that is a
 * branded validated reference (e.g. an event payload `{ player: ValidPlayer }`).
 *
 * @param type The type to inspect.
 * @param checker The TypeScript type checker.
 * @param contextNode The node used to resolve member symbol types.
 * @returns true if the type or any of its members is a validated reference.
 */
export function typeOrMembersHavePrevalidatedBrand(
  type: ts.Type,
  checker: ts.TypeChecker,
  contextNode: ts.Node
): boolean {
  if (typeHasPrevalidatedBrand(type)) return true;
  for (const prop of type.getProperties()) {
    if (prop.getName() === VALID_REFERENCE_BRAND) continue;
    const propType = checker.getTypeOfSymbolAtLocation(prop, contextNode);
    if (typeHasPrevalidatedBrand(propType)) return true;
  }
  return false;
}
