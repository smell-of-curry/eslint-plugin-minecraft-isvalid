import { AST_NODE_TYPES, type TSESTree } from '@typescript-eslint/utils';
import type * as ts from 'typescript';

import { findFirstAwait, getRootIdentifier, isFunctionNode } from './ast';
import {
  EARLY_CLOSURE_MARKER,
  EARLY_EXECUTION_CALL_MARKERS,
  EARLY_EXECUTION_READ_MARKERS,
  FORBIDDEN_IN_RESTRICTED_CALL_MARKERS,
  FORBIDDEN_IN_RESTRICTED_EDIT_MARKERS,
  PRIVILEGE_ESCAPE_METHODS,
  PROMISE_CONTINUATION_METHODS,
  RESTRICTED_CLOSURE_MARKER,
} from './constants';
import { isSyncCallbackNode } from './scope';
import {
  getCalleeSymbol,
  getSymbolDocumentationText,
  type TypeAwareServices,
} from './types';

/** Privilege level a statement may execute under. */
export type ExecutionPrivilege = 'restricted' | 'early' | 'default';

type PrivilegeBoundary =
  | { kind: 'restricted'; functionNode: TSESTree.Node }
  | { kind: 'early'; functionNode: TSESTree.Node }
  | { kind: 'system-escape' }
  | { kind: 'promise-continuation' }
  | { kind: 'plain-function' }
  | { kind: 'module-early' };

/**
 * Returns true when `text` contains any of the given marker sentences.
 *
 * @param text Documentation text to search.
 * @param markers Marker sentences to look for.
 * @returns true if any marker is present.
 */
export function documentationHasMarker(
  text: string,
  markers: readonly string[]
): boolean {
  return markers.some(marker => text.includes(marker));
}

/**
 * @param text Symbol documentation text.
 * @returns true if the symbol is forbidden to call in restricted execution.
 */
export function isForbiddenCallInRestricted(text: string): boolean {
  return documentationHasMarker(text, FORBIDDEN_IN_RESTRICTED_CALL_MARKERS);
}

/**
 * @param text Symbol documentation text.
 * @returns true if the property is forbidden to edit in restricted execution.
 */
export function isForbiddenEditInRestricted(text: string): boolean {
  return documentationHasMarker(text, FORBIDDEN_IN_RESTRICTED_EDIT_MARKERS);
}

/**
 * @param text Symbol documentation text.
 * @returns true if the function may be called in early execution.
 */
export function isEarlyCallable(text: string): boolean {
  return documentationHasMarker(text, EARLY_EXECUTION_CALL_MARKERS);
}

/**
 * @param text Symbol documentation text.
 * @returns true if the property may be read in early execution.
 */
export function isEarlyReadable(text: string): boolean {
  return documentationHasMarker(text, EARLY_EXECUTION_READ_MARKERS);
}

/**
 * Detects the privilege a subscribe/register callback body runs under from
 * JSDoc markers on the callee, with structural fallbacks for older .d.ts
 * packages that lack closure markers.
 *
 * @param functionNode The callback function node.
 * @param services Type-aware parser services.
 * @param checker The TypeScript type checker.
 * @returns the callback privilege, or null when this is not a privilege boundary.
 */
export function getCallbackPrivilege(
  functionNode: TSESTree.Node,
  services: TypeAwareServices,
  checker: ts.TypeChecker
): ExecutionPrivilege | null {
  const parent = functionNode.parent;
  if (!parent || parent.type !== AST_NODE_TYPES.CallExpression) return null;

  const argIndex = parent.arguments.findIndex(a => a === functionNode);
  if (argIndex === -1) return null;

  const callee = parent.callee;
  const docText = getCallDocumentationText(parent, services, checker);

  if (docText.includes(RESTRICTED_CLOSURE_MARKER)) return 'restricted';
  if (docText.includes(EARLY_CLOSURE_MARKER)) return 'early';

  // Structural / API-name fallbacks when the installed typings omit closure markers.
  if (callee.type === AST_NODE_TYPES.MemberExpression) {
    if (isRegisterCommandCallback(callee, argIndex)) return 'restricted';

    const beforeEvent = getBeforeEventSubscribeInfo(callee);
    if (beforeEvent)
      return beforeEvent.eventName === 'startup' ? 'early' : 'restricted';
  }

  return null;
}

/**
 * Resolves the execution privilege in effect at `node`.
 *
 * @param node The AST node to classify.
 * @param services Type-aware parser services.
 * @param checker The TypeScript type checker.
 * @param fileImportsTracked Whether the file imports a tracked Script API module.
 * @returns the privilege level at the node.
 */
export function getExecutionPrivilegeAt(
  node: TSESTree.Node,
  services: TypeAwareServices,
  checker: ts.TypeChecker,
  fileImportsTracked: boolean
): ExecutionPrivilege {
  const boundaries = collectPrivilegeBoundaries(
    node,
    services,
    checker,
    fileImportsTracked
  );
  return evaluatePrivilegeBoundaries(boundaries, node);
}

/**
 * Formats a human-readable API name for diagnostic messages.
 *
 * @param node The call or member expression being reported.
 * @param sourceCode The source code.
 * @returns a short API label such as `Entity.kill` or `world.getDimension`.
 */
export function formatApiName(
  node: TSESTree.Node,
  sourceCode: { getText(node: TSESTree.Node): string }
): string {
  if (node.type === AST_NODE_TYPES.CallExpression) {
    return sourceCode.getText(node.callee);
  }
  if (node.type === AST_NODE_TYPES.MemberExpression) {
    return sourceCode.getText(node);
  }
  return sourceCode.getText(node);
}

/**
 * Determines whether a Program imports any of the given tracked modules.
 *
 * @param program The program node.
 * @param trackedModules Module names to look for.
 * @returns true if any import/export-from references a tracked module.
 */
export function programImportsTrackedModule(
  program: TSESTree.Program,
  trackedModules: readonly string[]
): boolean {
  const tracked = new Set(trackedModules);
  for (const statement of program.body) {
    if (
      statement.type === AST_NODE_TYPES.ImportDeclaration &&
      typeof statement.source.value === 'string' &&
      tracked.has(statement.source.value)
    )
      return true;
    if (
      (statement.type === AST_NODE_TYPES.ExportNamedDeclaration ||
        statement.type === AST_NODE_TYPES.ExportAllDeclaration) &&
      statement.source &&
      typeof statement.source.value === 'string' &&
      tracked.has(statement.source.value)
    )
      return true;
  }
  return false;
}

/**
 * Collects privilege boundaries from `node` up to the Program (innermost first).
 *
 * @param node The starting node.
 * @param services Type-aware parser services.
 * @param checker The TypeScript type checker.
 * @param fileImportsTracked Whether the file imports a tracked module.
 * @returns privilege boundaries from innermost to outermost.
 */
function collectPrivilegeBoundaries(
  node: TSESTree.Node,
  services: TypeAwareServices,
  checker: ts.TypeChecker,
  fileImportsTracked: boolean
): PrivilegeBoundary[] {
  const boundaries: PrivilegeBoundary[] = [];
  let current: TSESTree.Node | undefined = node.parent;

  while (current) {
    if (isFunctionNode(current)) {
      if (isSyncCallbackNode(current)) {
        current = current.parent;
        continue;
      }

      if (isPrivilegeEscapeCallback(current)) {
        boundaries.push({ kind: 'system-escape' });
        current = current.parent;
        continue;
      }

      if (isPromiseContinuationCallback(current)) {
        boundaries.push({ kind: 'promise-continuation' });
        current = current.parent;
        continue;
      }

      const privilege = getCallbackPrivilege(current, services, checker);
      if (privilege === 'restricted') {
        boundaries.push({ kind: 'restricted', functionNode: current });
        current = current.parent;
        continue;
      }
      if (privilege === 'early') {
        boundaries.push({ kind: 'early', functionNode: current });
        current = current.parent;
        continue;
      }

      // Named/local helpers run at default privilege when linted directly;
      // restricted/early callers surface their violations via same-file
      // transitive propagation in the rule (reported at the call site).
      boundaries.push({ kind: 'plain-function' });
      return boundaries;
    }

    if (current.type === AST_NODE_TYPES.Program) {
      if (fileImportsTracked) boundaries.push({ kind: 'module-early' });
      break;
    }

    current = current.parent;
  }

  return boundaries;
}

/**
 * Evaluates an innermost-first boundary stack into a single privilege.
 *
 * @param boundaries Privilege boundaries, innermost first.
 * @param useNode The node whose privilege is being resolved.
 * @returns the effective privilege.
 */
function evaluatePrivilegeBoundaries(
  boundaries: PrivilegeBoundary[],
  useNode: TSESTree.Node
): ExecutionPrivilege {
  let privilege: ExecutionPrivilege = 'default';

  for (let i = boundaries.length - 1; i >= 0; i--) {
    const boundary = boundaries[i];
    switch (boundary.kind) {
      case 'module-early':
        privilege = 'early';
        break;
      case 'early':
        privilege = 'early';
        break;
      case 'restricted':
        privilege = isAfterAwaitInFunction(useNode, boundary.functionNode)
          ? 'default'
          : 'restricted';
        break;
      case 'system-escape':
        privilege = 'default';
        break;
      case 'promise-continuation':
        // Early does not escape across await/.then; restricted does.
        if (privilege !== 'early') privilege = 'default';
        break;
      case 'plain-function':
        privilege = 'default';
        break;
    }
  }

  return privilege;
}

/**
 * @param functionNode A function that is a call argument.
 * @returns true if it is a `system.run*` / `runJob` callback.
 */
function isPrivilegeEscapeCallback(functionNode: TSESTree.Node): boolean {
  const parent = functionNode.parent;
  if (!parent || parent.type !== AST_NODE_TYPES.CallExpression) return false;
  const callee = parent.callee;
  if (callee.type !== AST_NODE_TYPES.MemberExpression) return false;
  if (callee.computed || callee.property.type !== AST_NODE_TYPES.Identifier)
    return false;
  if (!PRIVILEGE_ESCAPE_METHODS.has(callee.property.name)) return false;

  // Prefer matching `system.<escape>`; also accept any receiver named via root id `system`.
  const root = getRootIdentifier(
    callee.object as TSESTree.LeftHandSideExpression
  );
  return !root || root.name === 'system';
}

/**
 * @param functionNode A function that is a call argument.
 * @returns true if it is a Promise `.then`/`.catch`/`.finally` callback.
 */
function isPromiseContinuationCallback(functionNode: TSESTree.Node): boolean {
  const parent = functionNode.parent;
  if (!parent || parent.type !== AST_NODE_TYPES.CallExpression) return false;
  const callee = parent.callee;
  if (callee.type !== AST_NODE_TYPES.MemberExpression) return false;
  if (callee.computed || callee.property.type !== AST_NODE_TYPES.Identifier)
    return false;
  return PROMISE_CONTINUATION_METHODS.has(callee.property.name);
}

/**
 * Whether `useNode` appears textually after the first `await`/`yield` in
 * `functionNode`'s body (nested functions ignored).
 *
 * @param useNode The use site.
 * @param functionNode The enclosing privilege-boundary function.
 * @returns true if the use is after an await/yield in that function.
 */
function isAfterAwaitInFunction(
  useNode: TSESTree.Node,
  functionNode: TSESTree.Node
): boolean {
  if (!isFunctionNode(functionNode)) return false;
  const body = functionNode.body;
  const firstAwait = findFirstAwait(body);
  if (!firstAwait || firstAwait.range[0] === undefined) return false;
  if (useNode.range[0] === undefined) return false;
  return useNode.range[0] >= firstAwait.range[1];
}

/**
 * Reads documentation text for a call expression's callee symbol.
 *
 * @param call The call expression.
 * @param services Type-aware parser services.
 * @param checker The TypeScript type checker.
 * @returns documentation text, or an empty string.
 */
function getCallDocumentationText(
  call: TSESTree.CallExpression,
  services: TypeAwareServices,
  checker: ts.TypeChecker
): string {
  const symbol = getCalleeSymbol(call, services, checker);
  if (!symbol) return '';
  return getSymbolDocumentationText(symbol, checker);
}

/**
 * @param callee The member callee of a call that received a callback argument.
 * @param argIndex The callback's argument index.
 * @returns true if this is `CustomCommandRegistry.registerCommand`'s execute callback.
 */
function isRegisterCommandCallback(
  callee: TSESTree.MemberExpression,
  argIndex: number
): boolean {
  if (argIndex !== 1) return false;
  if (callee.computed || callee.property.type !== AST_NODE_TYPES.Identifier)
    return false;
  return callee.property.name === 'registerCommand';
}

/**
 * Structural fallback: detect `*.beforeEvents.<event>.subscribe/unsubscribe`.
 *
 * @param callee The member callee expression.
 * @returns event info, or null when the shape does not match.
 */
function getBeforeEventSubscribeInfo(
  callee: TSESTree.MemberExpression
): { eventName: string } | null {
  if (callee.computed || callee.property.type !== AST_NODE_TYPES.Identifier)
    return null;
  if (
    callee.property.name !== 'subscribe' &&
    callee.property.name !== 'unsubscribe'
  )
    return null;

  const eventAccess = callee.object;
  if (eventAccess.type !== AST_NODE_TYPES.MemberExpression) return null;
  if (
    eventAccess.computed ||
    eventAccess.property.type !== AST_NODE_TYPES.Identifier
  )
    return null;

  const beforeEventsAccess = eventAccess.object;
  if (beforeEventsAccess.type !== AST_NODE_TYPES.MemberExpression) return null;
  if (
    beforeEventsAccess.computed ||
    beforeEventsAccess.property.type !== AST_NODE_TYPES.Identifier
  )
    return null;
  if (beforeEventsAccess.property.name !== 'beforeEvents') return null;

  return { eventName: eventAccess.property.name };
}
