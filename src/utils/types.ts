import type {
  ParserServicesWithTypeInformation,
  TSESLint,
  TSESTree,
} from '@typescript-eslint/utils';
import type * as ts from 'typescript';

import { getRootIdentifier, stripLeftHandSideWrappers } from './ast';
import { DEFAULT_TRACKED_TYPES, VALID_REFERENCE_BRAND } from './constants';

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
 * Resolves the declared (binding-site) type of a reference's root identifier.
 *
 * Control-flow narrowing such as `entity instanceof Player` rewrites the
 * use-site type to the subclass and drops the optional Valid* brand from
 * intersections. The binding's declared type still carries the brand, so
 * callers can fall back to this when the use-site type looks unbranded.
 *
 * @param expression The reference expression to inspect.
 * @param services Type-aware parser services.
 * @param checker The TypeScript type checker.
 * @param sourceCode The source code, used to resolve scopes.
 * @returns the binding's declared type, or null if it cannot be resolved.
 */
export function getBindingDeclaredType(
  expression: TSESTree.LeftHandSideExpression,
  services: TypeAwareServices,
  checker: ts.TypeChecker,
  sourceCode: Readonly<TSESLint.SourceCode>
): ts.Type | null {
  const rootId = getRootIdentifier(expression);
  if (!rootId) return null;

  let search: TSESLint.Scope.Scope | null = sourceCode.getScope(rootId);
  while (search) {
    const found = search.set.get(rootId.name);
    if (found && found.defs.length > 0) {
      const nameNode = found.defs[0].name;
      if (!nameNode) return null;
      const tsNode = services.esTreeNodeToTSNodeMap.get(nameNode as never) as
        | ts.Node
        | undefined;
      if (!tsNode) return null;
      return checker.getTypeAtLocation(tsNode);
    }
    search = search.upper;
  }

  return null;
}

/**
 * Whether a type is (or extends) a tracked Script API handle. Tracked handles
 * may expose nested Valid* members (e.g. `Player.onScreenDisplay`) without the
 * handle itself being prevalidated — those nested brands must not lift to the
 * parent.
 *
 * @param type The type to inspect.
 * @param trackedTypes Type names treated as tracked handles.
 * @param seen Types already visited, to guard against cyclic hierarchies.
 * @returns true if the type matches a tracked handle name.
 */
export function typeIsTrackedHandle(
  type: ts.Type,
  trackedTypes: ReadonlySet<string> = new Set(DEFAULT_TRACKED_TYPES),
  seen: Set<ts.Type> = new Set()
): boolean {
  if (seen.has(type)) return false;
  seen.add(type);

  if ('types' in type && Array.isArray(type.types)) {
    return (type.types as ts.Type[]).some(sub =>
      typeIsTrackedHandle(sub, trackedTypes, seen)
    );
  }

  const symbol = type.aliasSymbol ?? type.getSymbol();
  if (symbol && trackedTypes.has(symbol.getName())) return true;

  const bases = (type as ts.InterfaceType).getBaseTypes?.() ?? [];
  for (const base of bases) {
    if (typeIsTrackedHandle(base, trackedTypes, seen)) return true;
  }
  return false;
}

/**
 * Determines whether a type is branded, or — for non-handle object/event
 * payloads — has any member property that is a branded validated reference
 * (e.g. `{ player: ValidPlayer }`).
 *
 * Nested Valid* members on tracked handles (e.g. `Player.onScreenDisplay`)
 * do not make the handle itself prevalidated.
 *
 * @param type The type to inspect.
 * @param checker The TypeScript type checker.
 * @param contextNode The node used to resolve member symbol types.
 * @param trackedTypes Type names treated as tracked handles.
 * @returns true if the type or (for non-handles) any of its members is validated.
 */
export function typeOrMembersHavePrevalidatedBrand(
  type: ts.Type,
  checker: ts.TypeChecker,
  contextNode: ts.Node,
  trackedTypes: ReadonlySet<string> = new Set(DEFAULT_TRACKED_TYPES)
): boolean {
  if (typeHasPrevalidatedBrand(type)) return true;
  // Tracked handles keep their own isValid lifecycle; nested Valid* members
  // (onScreenDisplay, inventory.container, …) must not brand the parent.
  if (typeIsTrackedHandle(type, trackedTypes)) return false;
  for (const prop of type.getProperties()) {
    if (prop.getName() === VALID_REFERENCE_BRAND) continue;
    const propType = checker.getTypeOfSymbolAtLocation(prop, contextNode);
    if (typeHasPrevalidatedBrand(propType)) return true;
  }
  return false;
}
