import {
  AST_NODE_TYPES,
  ESLintUtils,
  type TSESTree,
} from '@typescript-eslint/utils';
import type * as ts from 'typescript';

import {
  createRule,
  DEFAULT_SAFE_PROPERTIES,
  DEFAULT_TRACKED_MODULES,
  DEFAULT_TRACKED_TYPES,
  getInnermostCarryingLoop,
  getRootIdentifier,
  getTypeOfNode as getTypeOfNodeShared,
  isForOfVariableInLoopWithAwait as isForOfVariableInLoopWithAwaitShared,
  isFromOuterFunctionScope as isFromOuterFunctionScopeShared,
  isIsValidMember,
  isLoopCarriedAcrossAwait,
  isOnlyThroughSafeCallbacks as isOnlyThroughSafeCallbacksShared,
  isPrevalidatedCallbackNode as isPrevalidatedCallbackNodeShared,
  isSyncCallbackNode,
  PREVALIDATED_SCOPE_GUARD,
  stripExpressionWrappers,
  stripLeftHandSideWrappers,
  subtreeContainsAwait,
  typeHasPrevalidatedBrand,
  VALID_REFERENCE_BRAND,
} from '../utils';

type RuleOptions = [
  {
    trackedTypes?: string[];
    trackedModules?: string[];
    safeProperties?: Record<string, string[]>;
  },
];

type MessageIds = 'missingIsValidCheck';

/** Shared empty result for safe-property lookups on untracked expressions. */
const EMPTY_PROPERTY_SET: ReadonlySet<string> = new Set<string>();

interface ScopeInfo {
  node: TSESTree.Node;
  guards: Map<string, number>;
  isFunctionBoundary: boolean;
  /**
   * Roots whose brand/guard was cleared by an await/yield that can reach the
   * current point. Only present on function-boundary scopes.
   */
  invalidatedRoots?: Set<string>;
  /**
   * Bindings in this function that carry a Valid* brand (directly or on a
   * member, e.g. `viewed` from `getBlockFromViewDirection`). Used so await
   * can invalidate branded member paths that never received a declaration
   * guard. Only present on function-boundary scopes.
   */
  brandedRoots?: Set<string>;
}

/**
 * Early-exit `if` guard that should apply after the statement, unless the
 * continuation path through `awaitSensitiveBranch` itself awaits.
 */
interface PendingAfterIf {
  keys: string[];
  awaitSensitiveBranch: 'consequent' | 'alternate' | null;
}

/**
 * Deep-copies a type-keyed safe-property record into a mutable form suitable
 * for the rule's `defaultOptions`.
 *
 * @param record The source map of type name to safe property names.
 * @returns a fresh record with copied property arrays.
 */
function cloneSafeProperties(
  record: Readonly<Record<string, readonly string[]>>
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [typeName, props] of Object.entries(record))
    result[typeName] = [...props];
  return result;
}

/**
 * Builds a lookup of type name to the set of safe property names for that type.
 *
 * @param record The map of type name to safe property names.
 * @returns a map keyed by type name whose values are sets of property names.
 */
function buildSafePropertyMap(
  record: Readonly<Record<string, readonly string[]>>
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const [typeName, props] of Object.entries(record))
    result.set(typeName, new Set(props));
  return result;
}

export const requireIsValidCheck = createRule<RuleOptions, MessageIds>({
  name: 'require-is-valid-check',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Ensure @minecraft/server instances are re-validated with isValid before use after invalidation points.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          trackedTypes: {
            type: 'array',
            items: { type: 'string' },
          },
          trackedModules: {
            type: 'array',
            items: { type: 'string' },
          },
          safeProperties: {
            type: 'object',
            additionalProperties: {
              type: 'array',
              items: { type: 'string' },
            },
            description:
              'Map of tracked type name to the properties that stay accessible on that type (and its subclasses) regardless of isValid state, e.g. { "Entity": ["id", "typeId"] }.',
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missingIsValidCheck:
        'Validate {{name}}.isValid before using this {{typeName}} reference after await/yield or inside a deferred callback.',
    },
  },
  defaultOptions: [
    {
      trackedTypes: [...DEFAULT_TRACKED_TYPES],
      trackedModules: [...DEFAULT_TRACKED_MODULES],
      safeProperties: cloneSafeProperties(DEFAULT_SAFE_PROPERTIES),
    },
  ],
  create(context, [rawOptions = {} as RuleOptions[0]]) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();
    const sourceCode = context.sourceCode;

    const options = {
      trackedTypes: rawOptions.trackedTypes?.length
        ? new Set(rawOptions.trackedTypes)
        : new Set<string>(DEFAULT_TRACKED_TYPES),
      trackedModules: rawOptions.trackedModules?.length
        ? rawOptions.trackedModules
        : [...DEFAULT_TRACKED_MODULES],
      safeProperties: buildSafePropertyMap(
        rawOptions.safeProperties &&
          Object.keys(rawOptions.safeProperties).length
          ? rawOptions.safeProperties
          : DEFAULT_SAFE_PROPERTIES
      ),
    };

    const scopeStack: ScopeInfo[] = [];
    const pendingGuardsAfterIf = new WeakMap<
      TSESTree.IfStatement,
      PendingAfterIf[]
    >();
    const savedGuardsBeforeIf = new WeakMap<TSESTree.IfStatement, string[]>();
    const invalidatedRootsBeforeExitingBranch = new WeakMap<
      TSESTree.Node,
      Set<string>
    >();
    /** Temporary &&-right / ternary-consequent guards to pop on expression exit. */
    const expressionGuardStack: {
      node: TSESTree.Node;
      keys: string[];
    }[] = [];
    /**
     * Positive `isValid` keys from a `while`/`for` test. They cover the body
     * until an `await` in that loop, then the set is cleared.
     */
    const loopTestGuards = new Map<TSESTree.Node, Set<string>>();

    return {
      Program(node) {
        pushScope(node, true);
      },
      'Program:exit'(node) {
        popScope(node);
      },
      FunctionDeclaration(node) {
        pushScope(node, true);
        guardFunctionParameters(node);
      },
      'FunctionDeclaration:exit'(node) {
        popScope(node);
      },
      FunctionExpression(node) {
        pushScope(node, true);
        guardFunctionParameters(node);
      },
      'FunctionExpression:exit'(node) {
        popScope(node);
      },
      ArrowFunctionExpression(node) {
        pushScope(node, true);
        guardFunctionParameters(node);
      },
      'ArrowFunctionExpression:exit'(node) {
        popScope(node);
      },
      BlockStatement(node) {
        pushScope(node, false);
        addBranchGuards(node);
      },
      'BlockStatement:exit'(node) {
        popScope(node);
      },
      IfStatement(node) {
        enterInlineIfBranch(node);

        if (node.alternate) {
          const keys = new Set<string>();
          for (const scope of scopeStack) {
            for (const [key, count] of scope.guards) {
              if (count > 0) keys.add(key);
            }
          }
          if (keys.size > 0) {
            savedGuardsBeforeIf.set(node, [...keys]);
          }
        }

        const negativeTargets = collectNegativeGuardTargets(node.test);
        if (
          negativeTargets.length > 0 &&
          branchGuaranteesEarlyExit(node.consequent)
        ) {
          const keys = resolveGuardKeys(negativeTargets);
          // Continuation is reached only when the test is false — via the
          // alternate if present, otherwise by skipping the if entirely.
          if (keys.length > 0) {
            appendPendingAfterIf(node, {
              keys,
              awaitSensitiveBranch: node.alternate ? 'alternate' : null,
            });
          }
        }

        const positiveTargets = collectPositiveGuardTargets(node.test);
        if (
          positiveTargets.length > 0 &&
          branchGuaranteesEarlyExit(node.alternate)
        ) {
          const keys = resolveGuardKeys(positiveTargets);
          // Continuation is reached only when the test is true — through the
          // consequent. Awaits only in the early-exit alternate are irrelevant.
          if (keys.length > 0) {
            appendPendingAfterIf(node, {
              keys,
              awaitSensitiveBranch: 'consequent',
            });
          }
        }
      },
      'IfStatement:exit'(node) {
        const pendingEntries = pendingGuardsAfterIf.get(node);
        if (pendingEntries?.length) {
          for (const pending of pendingEntries) {
            const side =
              pending.awaitSensitiveBranch === 'alternate'
                ? node.alternate
                : pending.awaitSensitiveBranch === 'consequent'
                  ? node.consequent
                  : null;
            // Only skip applying the post-if guard when the continuation path
            // itself can await — not when a mutually exclusive early-exit
            // branch awaits before returning.
            if (side && subtreeContainsAwait(side)) continue;
            addGuardsToCurrentScope(pending.keys);
          }
          pendingGuardsAfterIf.delete(node);
        }
        exitInlineIfBranch(node);
      },
      ExpressionStatement(node) {
        enterInlineIfBranch(node);
      },
      'ExpressionStatement:exit'(node) {
        exitInlineIfBranch(node);
      },
      ReturnStatement(node) {
        enterInlineIfBranch(node);
      },
      'ReturnStatement:exit'(node) {
        exitInlineIfBranch(node);
      },
      ThrowStatement(node) {
        enterInlineIfBranch(node);
      },
      'ThrowStatement:exit'(node) {
        exitInlineIfBranch(node);
      },
      'LogicalExpression[operator="&&"] > .left:exit'(
        node: TSESTree.Expression
      ) {
        const parent = node.parent;
        if (
          !parent ||
          parent.type !== AST_NODE_TYPES.LogicalExpression ||
          parent.operator !== '&&'
        )
          return;
        const keys = resolveGuardKeys(
          collectPositiveGuardTargetsAfterLastInvalidation(parent.left)
        );
        if (!keys.length) return;
        addGuardsToCurrentScope(keys);
        expressionGuardStack.push({ node: parent, keys });
      },
      'LogicalExpression[operator="&&"]:exit'(
        node: TSESTree.LogicalExpression
      ) {
        popExpressionGuards(node);
      },
      'ConditionalExpression > .test:exit'(node: TSESTree.Expression) {
        const parent = node.parent;
        if (!parent || parent.type !== AST_NODE_TYPES.ConditionalExpression)
          return;
        const keys = resolveGuardKeys(
          collectPositiveGuardTargetsAfterLastInvalidation(parent.test)
        );
        if (!keys.length) return;
        addGuardsToCurrentScope(keys);
        expressionGuardStack.push({ node: parent, keys });
      },
      'ConditionalExpression > .consequent:exit'(node: TSESTree.Expression) {
        const parent = node.parent;
        if (!parent || parent.type !== AST_NODE_TYPES.ConditionalExpression)
          return;
        // Positive guards apply only to the consequent, not the alternate.
        popExpressionGuards(parent);
      },
      'ConditionalExpression:exit'(node: TSESTree.ConditionalExpression) {
        popExpressionGuards(node);
      },
      CallExpression(node) {
        const guardedArgIdx = getValidTypeGuardArgIndex(node);
        const nativeCallee = isTrackedModuleCallee(node);
        for (let i = 0; i < node.arguments.length; i++) {
          if (i === guardedArgIdx) continue;
          const argument = node.arguments[i];
          if (argument.type === AST_NODE_TYPES.SpreadElement) {
            inspectReferenceUsage(argument.argument);
            continue;
          }
          // Passing a handle into a non-native parameter that does not claim
          // Valid* is the callee's problem. Native calls and branded
          // parameters still count as uses.
          if (!nativeCallee && argumentDelegatesValidation(argument)) continue;
          inspectReferenceUsage(argument);
        }
      },
      NewExpression(node) {
        for (const argument of node.arguments ?? []) {
          if (argument.type === AST_NODE_TYPES.SpreadElement) {
            inspectReferenceUsage(argument.argument);
            continue;
          }
          inspectReferenceUsage(argument);
        }
      },
      'WhileStatement > .test:exit'(node: TSESTree.Expression) {
        registerLoopTestGuards(node);
      },
      'ForStatement > .test:exit'(node: TSESTree.Expression) {
        registerLoopTestGuards(node);
      },
      'AwaitExpression:exit'(node) {
        invalidateAllGuards(node);
      },
      'YieldExpression:exit'(node) {
        invalidateAllGuards(node);
      },
      AssignmentExpression(node) {
        const key = getExpressionKey(
          node.left as TSESTree.LeftHandSideExpression
        );
        if (!key) return;

        clearGuardForKey(key);

        // Only branded/prevalidated values are known-valid at assignment.
        // Plain tracked aliases must still be checked before use.
        const left = node.left as TSESTree.LeftHandSideExpression;
        if (isPrevalidatedReference(left) || hasPrevalidatedMembersOn(left)) {
          registerBrandedRoot(getRootKey(key));
        }
        if (isPrevalidatedReference(left)) {
          addGuardsToCurrentScope([key]);
        }
      },
      VariableDeclarator(node) {
        if (!node.init) return;

        if (node.id.type === AST_NODE_TYPES.Identifier) {
          const id = node.id as TSESTree.LeftHandSideExpression;
          if (isPrevalidatedReference(id) || hasPrevalidatedMembers(node.id)) {
            registerBrandedRoot(node.id.name);
          }
          if (isPrevalidatedReference(id)) {
            addGuardsToCurrentScope([node.id.name]);
          }
          return;
        }

        if (
          node.id.type === AST_NODE_TYPES.ObjectPattern ||
          node.id.type === AST_NODE_TYPES.ArrayPattern
        ) {
          guardPrevalidatedBindingPattern(node.id);
        }
      },
      MemberExpression(node) {
        if (isIsValidMember(node)) return;
        handleTrackedMemberUsage(node);
      },
      ChainExpression(node) {
        if (node.expression.type !== AST_NODE_TYPES.MemberExpression) return;
        if (isIsValidMember(node.expression)) return;
        handleTrackedMemberUsage(node.expression);
      },
      ForOfStatement(node) {
        enterInlineIfBranch(node);
        if (node.await) invalidateAllGuards(node);
        if (!node.await && !subtreeContainsAwait(node.body))
          guardLoopVariable(node.left);
      },
      'ForOfStatement:exit'(node) {
        exitInlineIfBranch(node);
      },
      ForInStatement(node) {
        enterInlineIfBranch(node);
        guardLoopVariable(node.left);
      },
      'ForInStatement:exit'(node) {
        exitInlineIfBranch(node);
      },
      ForStatement(node) {
        enterInlineIfBranch(node);
      },
      'ForStatement:exit'(node) {
        exitInlineIfBranch(node);
      },
      WhileStatement(node) {
        enterInlineIfBranch(node);
      },
      'WhileStatement:exit'(node) {
        exitInlineIfBranch(node);
      },
      DoWhileStatement(node) {
        enterInlineIfBranch(node);
      },
      'DoWhileStatement:exit'(node) {
        exitInlineIfBranch(node);
      },
    };

    function pushScope(node: TSESTree.Node, isFunctionBoundary: boolean) {
      scopeStack.push({
        node,
        guards: new Map(),
        isFunctionBoundary,
        invalidatedRoots: isFunctionBoundary ? new Set() : undefined,
        brandedRoots: isFunctionBoundary ? new Set() : undefined,
      });
    }

    function popScope(node: TSESTree.Node) {
      const previousInvalidatedRoots =
        invalidatedRootsBeforeExitingBranch.get(node);
      if (previousInvalidatedRoots) {
        const invalidatedRoots = getCurrentInvalidatedRoots();
        invalidatedRoots?.clear();
        for (const root of previousInvalidatedRoots)
          invalidatedRoots?.add(root);
        invalidatedRootsBeforeExitingBranch.delete(node);
      }

      const scope = scopeStack[scopeStack.length - 1];
      if (scope?.node === node) {
        scopeStack.pop();
      }
    }

    /**
     * Appends a post-if pending guard entry for later application on exit.
     *
     * @param node The if statement that owns the pending guards.
     * @param entry The keys and which branch can await on the continuation.
     */
    function appendPendingAfterIf(
      node: TSESTree.IfStatement,
      entry: PendingAfterIf
    ): void {
      const existing = pendingGuardsAfterIf.get(node);
      if (existing) existing.push(entry);
      else pendingGuardsAfterIf.set(node, [entry]);
    }

    /**
     * Returns the invalidated-root set for the innermost function scope.
     *
     * @returns the set, or null when not inside a function scope.
     */
    function getCurrentInvalidatedRoots(): Set<string> | null {
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const roots = scopeStack[index].invalidatedRoots;
        if (roots) return roots;
      }
      return null;
    }

    /**
     * Returns the branded-root set for the innermost function scope.
     *
     * @returns the set, or null when not inside a function scope.
     */
    function getCurrentBrandedRoots(): Set<string> | null {
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const roots = scopeStack[index].brandedRoots;
        if (roots) return roots;
      }
      return null;
    }

    /**
     * Records a binding that carries Valid* brand information so await/yield
     * can invalidate branded member paths rooted at it.
     *
     * @param name The binding name to track.
     */
    function registerBrandedRoot(name: string): void {
      getCurrentBrandedRoots()?.add(name);
      unmarkInvalidated(name);
    }

    /**
     * Extracts the root binding name from a guard key (`viewed.block` →
     * `viewed`, `this.x` → `this`).
     *
     * @param key The expression guard key.
     * @returns the root binding name.
     */
    function getRootKey(key: string): string {
      if (key.startsWith('this.') || key === 'this') return 'this';
      if (key.startsWith('super.') || key === 'super') return 'super';
      const dot = key.indexOf('.');
      const bracket = key.indexOf('[');
      let end = key.length;
      if (dot >= 0) end = Math.min(end, dot);
      if (bracket >= 0) end = Math.min(end, bracket);
      return key.slice(0, end);
    }

    /**
     * Marks a guard key's root as invalidated by await/yield.
     *
     * @param key The guard key that was cleared.
     */
    function markInvalidated(key: string): void {
      getCurrentInvalidatedRoots()?.add(getRootKey(key));
    }

    /**
     * Clears the invalidated mark for a root after a fresh guard/recheck.
     *
     * @param key The guard key that was re-established.
     */
    function unmarkInvalidated(key: string): void {
      getCurrentInvalidatedRoots()?.delete(getRootKey(key));
    }

    /**
     * Whether the root binding of `expression` was cleared by an await/yield
     * that can still reach the current point.
     *
     * @param expression The reference being used.
     * @returns true if the root is in the invalidated set.
     */
    function isRootInvalidated(
      expression: TSESTree.LeftHandSideExpression
    ): boolean {
      const roots = getCurrentInvalidatedRoots();
      if (!roots?.size) return false;
      const rootName = getRootBindingName(expression);
      if (!rootName) return false;
      return roots.has(rootName);
    }

    /**
     * Whether a branded reference still needs an isValid recheck despite its
     * type brand (await-invalidated root, deferred capture, or for-of+await).
     *
     * @param expression The branded reference being used.
     * @returns true if the brand alone is not enough.
     */
    function brandRequiresRevalidation(
      expression: TSESTree.LeftHandSideExpression
    ): boolean {
      if (isRootInvalidated(expression)) return true;

      const rootId = getRootIdentifier(expression);
      if (!rootId) return false;

      if (isForOfVariableInLoopWithAwaitShared(rootId, sourceCode)) return true;
      if (isLoopCarriedAcrossAwait(rootId, sourceCode)) return true;

      return (
        isFromOuterFunctionScope(rootId) && !isOnlyThroughSafeCallbacks(rootId)
      );
    }

    /**
     * Root binding name for a left-hand-side expression (`player`, `this`, …).
     *
     * @param expression The expression to inspect.
     * @returns the root name, or null when the chain does not start at one.
     */
    function getRootBindingName(
      expression: TSESTree.LeftHandSideExpression
    ): string | null {
      const node = stripLeftHandSideWrappers(expression);
      if (node.type === AST_NODE_TYPES.Identifier) return node.name;
      if (node.type === AST_NODE_TYPES.ThisExpression) return 'this';
      if (node.type === AST_NODE_TYPES.Super) return 'super';
      if (node.type === AST_NODE_TYPES.MemberExpression) {
        return getRootBindingName(
          node.object as TSESTree.LeftHandSideExpression
        );
      }
      return null;
    }

    /**
     * If `node` sits inside an `if` branch that always returns or throws before
     * rejoining, returns that branch statement. Awaits there must not taint
     * guards on the mutually exclusive continuation path. `break`/`continue`
     * are excluded because execution can rejoin later in the same function.
     *
     * @param node The await/yield (or ancestor) to inspect.
     * @returns the always-exiting branch, or null.
     */
    function findAlwaysExitingIfBranch(
      node: TSESTree.Node
    ): TSESTree.Statement | null {
      let current: TSESTree.Node | undefined = node.parent ?? undefined;
      while (current) {
        if (
          current.type === AST_NODE_TYPES.ArrowFunctionExpression ||
          current.type === AST_NODE_TYPES.FunctionExpression ||
          current.type === AST_NODE_TYPES.FunctionDeclaration
        ) {
          return null;
        }

        const parent: TSESTree.Node | undefined = current.parent ?? undefined;
        if (parent?.type === AST_NODE_TYPES.IfStatement) {
          if (
            parent.consequent === current &&
            branchGuaranteesFunctionExit(parent.consequent)
          ) {
            return parent.consequent;
          }
          if (
            parent.alternate === current &&
            branchGuaranteesFunctionExit(parent.alternate)
          ) {
            return parent.alternate;
          }
        }
        current = parent;
      }
      return null;
    }

    /**
     * Whether `node` is a non-block consequent/alternate of an `if`.
     * Block branches are owned by the {@link BlockStatement} visitor.
     *
     * @param node The statement to inspect.
     * @returns true if the statement is an inline if-branch.
     */
    function isInlineIfBranch(node: TSESTree.Node): boolean {
      const parent = node.parent;
      if (!parent || parent.type !== AST_NODE_TYPES.IfStatement) return false;
      if (node.type === AST_NODE_TYPES.BlockStatement) return false;
      return parent.consequent === node || parent.alternate === node;
    }

    /**
     * Pushes a temporary scope and applies positive/negative guards for an
     * unbraced `if` branch so uses inside that statement are covered without
     * leaking guards afterward.
     *
     * @param node The inline if-branch statement.
     */
    function enterInlineIfBranch(node: TSESTree.Node): void {
      if (!isInlineIfBranch(node)) return;
      pushScope(node, false);
      addBranchGuardsForIfChild(node);
    }

    /**
     * Pops the temporary scope created by {@link enterInlineIfBranch}.
     *
     * @param node The inline if-branch statement.
     */
    function exitInlineIfBranch(node: TSESTree.Node): void {
      if (!isInlineIfBranch(node)) return;
      popScope(node);
    }

    function addBranchGuards(node: TSESTree.BlockStatement) {
      addBranchGuardsForIfChild(node);
    }

    /**
     * Applies if-test guards to the current scope when `node` is the
     * consequent or alternate of an `IfStatement`.
     *
     * @param node The if-branch statement (block or inline).
     */
    function addBranchGuardsForIfChild(node: TSESTree.Node): void {
      const parent = node.parent;
      if (!parent || parent.type !== AST_NODE_TYPES.IfStatement) return;

      if (parent.consequent === node) {
        addGuardsToCurrentScope(
          resolveGuardKeys(collectPositiveGuardTargets(parent.test))
        );
        return;
      }

      if (parent.alternate === node) {
        const saved = savedGuardsBeforeIf.get(parent);
        if (saved) {
          addGuardsToCurrentScope(saved);
          savedGuardsBeforeIf.delete(parent);
        }
        addGuardsToCurrentScope(
          resolveGuardKeys(collectNegativeGuardTargets(parent.test))
        );
      }
    }

    /**
     * Removes temporary expression-level guards pushed for `&&` / ternary.
     *
     * @param node The logical or conditional expression that owned the guards.
     */
    function popExpressionGuards(node: TSESTree.Node): void {
      const top = expressionGuardStack[expressionGuardStack.length - 1];
      if (!top || top.node !== node) return;
      expressionGuardStack.pop();
      removeGuardsFromCurrentScope(top.keys);
    }

    function guardFunctionParameters(
      node:
        | TSESTree.FunctionDeclaration
        | TSESTree.FunctionExpression
        | TSESTree.ArrowFunctionExpression
    ) {
      const prevalidatedCallback = isPrevalidatedCallbackNodeShared(
        node,
        services,
        checker
      );
      if (prevalidatedCallback)
        addGuardsToCurrentScope([PREVALIDATED_SCOPE_GUARD]);
      for (const param of node.params) {
        guardParameterPattern(param, prevalidatedCallback);
      }
    }

    function guardParameterPattern(
      pattern: TSESTree.Parameter,
      fromPrevalidatedCallback = false
    ): void {
      if (pattern.type === AST_NODE_TYPES.Identifier) {
        if (
          !fromPrevalidatedCallback &&
          !isPrevalidatedReference(
            pattern as TSESTree.LeftHandSideExpression
          ) &&
          !hasPrevalidatedMembers(pattern)
        )
          return;
        registerBrandedRoot(pattern.name);
        addGuardsToCurrentScope([pattern.name]);
        return;
      }

      if (pattern.type === AST_NODE_TYPES.AssignmentPattern) {
        guardPrevalidatedBindingPattern(pattern.left);
        return;
      }

      if (pattern.type === AST_NODE_TYPES.RestElement) {
        guardPrevalidatedBindingPattern(pattern.argument);
        return;
      }

      if (
        pattern.type === AST_NODE_TYPES.ObjectPattern ||
        pattern.type === AST_NODE_TYPES.ArrayPattern
      ) {
        // Prevalidated event callbacks may destructure `{ player }`. Guard
        // bindings that are actually branded. A plain tracked handle
        // (`block`) is not covered just because a sibling (`player`) is.
        if (fromPrevalidatedCallback) {
          guardBindingPattern(pattern, node =>
            guardPrevalidatedCallbackBinding(node)
          );
          return;
        }
        guardPrevalidatedBindingPattern(pattern);
      }
    }

    function guardPrevalidatedBindingPattern(pattern: TSESTree.Node): void {
      guardBindingPattern(pattern, node => isPrevalidatedReference(node));
    }

    function guardBindingPattern(
      pattern: TSESTree.Node,
      shouldGuard: (node: TSESTree.LeftHandSideExpression) => boolean
    ): void {
      if (pattern.type === AST_NODE_TYPES.Identifier) {
        if (!shouldGuard(pattern as TSESTree.LeftHandSideExpression)) return;
        registerBrandedRoot(pattern.name);
        addGuardsToCurrentScope([pattern.name]);
        return;
      }

      if (pattern.type === AST_NODE_TYPES.AssignmentPattern) {
        guardBindingPattern(pattern.left, shouldGuard);
        return;
      }

      if (pattern.type === AST_NODE_TYPES.RestElement) {
        guardBindingPattern(pattern.argument, shouldGuard);
        return;
      }

      if (pattern.type === AST_NODE_TYPES.ObjectPattern) {
        for (const property of pattern.properties) {
          if (property.type === AST_NODE_TYPES.RestElement) {
            guardBindingPattern(property.argument, shouldGuard);
            continue;
          }

          if (isBindingPatternNode(property.value)) {
            guardBindingPattern(property.value, shouldGuard);
          }
        }
        return;
      }

      if (pattern.type === AST_NODE_TYPES.ArrayPattern) {
        for (const element of pattern.elements) {
          if (!element || !isBindingPatternNode(element)) continue;
          guardBindingPattern(element, shouldGuard);
        }
      }
    }

    function isBindingPatternNode(node: TSESTree.Node): boolean {
      return (
        node.type === AST_NODE_TYPES.Identifier ||
        node.type === AST_NODE_TYPES.AssignmentPattern ||
        node.type === AST_NODE_TYPES.RestElement ||
        node.type === AST_NODE_TYPES.ObjectPattern ||
        node.type === AST_NODE_TYPES.ArrayPattern
      );
    }

    /**
     * Whether a destructured event-callback binding should start guarded.
     * A plain `Block` is not known-valid just because the callback is.
     * Other bindings stay guarded (the callback's player/entity contract).
     *
     * @param node The binding to inspect.
     * @returns true if the binding is known-valid for this callback.
     */
    function guardPrevalidatedCallbackBinding(
      node: TSESTree.LeftHandSideExpression
    ): boolean {
      return !isUnbrandedBlock(node);
    }

    /**
     * Whether `expression` is a `Block` with no Valid* brand. A guard on the
     * parent event does not prove the chunk is still loaded.
     *
     * @param expression The member or binding being used.
     * @returns true if this block still needs its own `isValid` check.
     */
    function isUnbrandedBlock(
      expression: TSESTree.LeftHandSideExpression
    ): boolean {
      const type = getTypeOfNode(expression);
      if (!type || getTrackedTypeNameFromType(type) !== 'Block') return false;
      return !isPrevalidatedType(type);
    }

    function isPrevalidatedReference(
      node: TSESTree.LeftHandSideExpression
    ): boolean {
      const type = getTypeOfNode(node);
      if (!type) return false;
      return isPrevalidatedType(type);
    }

    function hasPrevalidatedMembers(node: TSESTree.Identifier): boolean {
      return hasPrevalidatedMembersOn(node as TSESTree.LeftHandSideExpression);
    }

    /**
     * Whether a left-hand-side expression's type has any Valid*-branded member.
     *
     * @param node The expression to inspect.
     * @returns true if a member property is a prevalidated reference.
     */
    function hasPrevalidatedMembersOn(
      node: TSESTree.LeftHandSideExpression
    ): boolean {
      const type = getTypeOfNode(node);
      if (!type) return false;
      const tsNode = services.esTreeNodeToTSNodeMap.get(node as never) as
        | ts.Node
        | undefined;
      if (!tsNode) return false;
      return typeHasPrevalidatedProperties(type, tsNode);
    }

    function typeHasPrevalidatedProperties(
      type: ts.Type,
      contextNode: ts.Node
    ): boolean {
      // Tracked handles may expose nested Valid* members (e.g. Player's
      // onScreenDisplay) without the handle itself being prevalidated.
      if (getTrackedTypeNameFromType(type)) return false;
      for (const prop of type.getProperties()) {
        if (prop.getName() === VALID_REFERENCE_BRAND) continue;
        const propType = checker.getTypeOfSymbolAtLocation(prop, contextNode);
        if (isPrevalidatedType(propType)) return true;
      }
      if ('types' in type && Array.isArray(type.types)) {
        for (const sub of type.types as ts.Type[]) {
          if (typeHasPrevalidatedProperties(sub, contextNode)) return true;
        }
      }
      return false;
    }

    function isPrevalidatedType(type: ts.Type): boolean {
      if (hasValidReferenceBrand(type)) return true;

      const aliasName = type.aliasSymbol?.getName();
      if (aliasName && isValidAliasName(aliasName)) return true;

      if (!('types' in type) || !Array.isArray(type.types)) return false;
      return (type.types as ts.Type[]).some(subType =>
        isPrevalidatedType(subType)
      );
    }

    function hasValidReferenceBrand(type: ts.Type): boolean {
      return type
        .getProperties()
        .some(symbol => symbol.getName() === VALID_REFERENCE_BRAND);
    }

    function isValidAliasName(aliasName: string): boolean {
      if (!aliasName.startsWith('Valid')) return false;
      const baseTypeName = aliasName.slice('Valid'.length);
      if (!baseTypeName) return false;
      return options.trackedTypes.has(baseTypeName);
    }

    function guardLoopVariable(
      left: TSESTree.ForOfStatement['left'] | TSESTree.ForInStatement['left']
    ) {
      if (left.type === AST_NODE_TYPES.VariableDeclaration) {
        for (const declaration of left.declarations) {
          if (declaration.id.type !== AST_NODE_TYPES.Identifier) continue;
          if (
            !isPrevalidatedReference(
              declaration.id as TSESTree.LeftHandSideExpression
            )
          )
            continue;
          registerBrandedRoot(declaration.id.name);
          addGuardsToCurrentScope([declaration.id.name]);
        }
        return;
      }

      if (left.type !== AST_NODE_TYPES.Identifier) return;
      if (!isPrevalidatedReference(left as TSESTree.LeftHandSideExpression))
        return;
      registerBrandedRoot(left.name);
      addGuardsToCurrentScope([left.name]);
    }

    function addGuardsToCurrentScope(keys: string[]) {
      const scope = scopeStack[scopeStack.length - 1];
      if (!scope) return;

      for (const key of keys) {
        unmarkInvalidated(key);
        const count = scope.guards.get(key) ?? 0;
        scope.guards.set(key, count + 1);
      }
    }

    /**
     * Decrements guard counts for `keys` on the current scope (used when an
     * expression-level guard ends).
     *
     * @param keys The expression guard keys to remove.
     */
    function removeGuardsFromCurrentScope(keys: string[]) {
      const scope = scopeStack[scopeStack.length - 1];
      if (!scope) return;

      for (const key of keys) {
        const count = scope.guards.get(key) ?? 0;
        if (count <= 1) scope.guards.delete(key);
        else scope.guards.set(key, count - 1);
      }
    }

    function clearGuardForKey(key: string) {
      for (const scope of scopeStack) {
        scope.guards.delete(key);
      }
    }

    /**
     * Clears live guards after an await/yield. When the await sits in an
     * always-exiting `if` branch, only that branch's scopes are cleared so the
     * mutually exclusive continuation keeps its guards.
     *
     * @param atNode The await/yield (or for-await) that triggered invalidation.
     */
    function invalidateAllGuards(atNode: TSESTree.Node) {
      clearLoopTestGuardsAt(atNode);
      const exitingBranch = findAlwaysExitingIfBranch(atNode);

      if (exitingBranch) {
        const invalidatedRoots = getCurrentInvalidatedRoots();
        if (!invalidatedRootsBeforeExitingBranch.has(exitingBranch)) {
          invalidatedRootsBeforeExitingBranch.set(
            exitingBranch,
            new Set(invalidatedRoots ?? [])
          );
        }

        let clearScope = true;
        for (let index = scopeStack.length - 1; index >= 0; index--) {
          const scope = scopeStack[index];
          for (const key of scope.guards.keys()) markInvalidated(key);
          if (clearScope) scope.guards.clear();
          if (scope.node === exitingBranch) clearScope = false;

          if (scope.isFunctionBoundary) {
            if (scope.brandedRoots) {
              for (const root of scope.brandedRoots) markInvalidated(root);
            }
            break;
          }
        }
        expressionGuardStack.length = 0;
        return;
      }

      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const scope = scopeStack[index];
        for (const key of scope.guards.keys()) markInvalidated(key);
        scope.guards.clear();

        if (scope.isFunctionBoundary) {
          // Full sync stretch ended: every branded binding in this function
          // (including member-path roots like `viewed`) is stale until recheck
          // or a fresh post-await declaration.
          if (scope.brandedRoots) {
            for (const root of scope.brandedRoots) markInvalidated(root);
          }
          break;
        }
      }
      // Expression-level guards are cleared with their owning scopes; drop
      // stack entries so later :exit handlers do not double-remove.
      expressionGuardStack.length = 0;
    }

    /**
     * Whether `key` is guarded in the current scope stack without crossing a
     * deferred (non-sync) function boundary. Sync callbacks are transparent.
     *
     * @param key The expression guard key to look up.
     * @returns true if a live guard is visible across sync-only boundaries.
     */
    function isGuardedAcrossSyncBoundaries(key: string): boolean {
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const scope = scopeStack[index];
        const count = scope.guards.get(key);
        if (count && count > 0) return true;
        if (!scope.isFunctionBoundary) continue;
        if (isSyncCallbackNode(scope.node)) continue;
        break;
      }
      return false;
    }

    /**
     * Like {@link isGuardedAcrossSyncBoundaries}, but for a member expression's
     * base object chain (e.g. guarding `event` covers `event.hurtEntity`).
     *
     * @param expression The member expression whose bases are checked.
     * @returns true if a base object is guarded across sync-only boundaries.
     */
    function isBaseObjectGuardedAcrossSyncBoundaries(
      expression: TSESTree.LeftHandSideExpression
    ): boolean {
      const node = stripLeftHandSideWrappers(expression);
      if (node.type !== AST_NODE_TYPES.MemberExpression) return false;

      const baseObject = node.object as TSESTree.LeftHandSideExpression;
      const baseKey = getExpressionKey(baseObject);
      if (!baseKey) return false;
      if (guardCoversUse(baseKey, baseObject)) return true;

      return isBaseObjectGuardedAcrossSyncBoundaries(baseObject);
    }

    /**
     * Whether `key` is guarded for this use. A guard established before an
     * awaiting loop does not cover the next iteration; only a guard inside
     * that loop does. Sync callbacks inside the loop still see it.
     *
     * @param key The expression guard key.
     * @param expression The reference being used.
     * @returns true if a visible guard covers the use.
     */
    function guardCoversUse(
      key: string,
      expression: TSESTree.LeftHandSideExpression
    ): boolean {
      const rootId = getRootIdentifier(expression);
      if (!rootId || !isLoopCarriedAcrossAwait(rootId, sourceCode)) {
        return isGuardedAcrossSyncBoundaries(key);
      }
      return isGuardedInsideCarryingLoop(key, rootId, expression);
    }

    /**
     * Whether `key` has a guard in a scope nested inside the awaiting loop
     * that carries `rootId`.
     *
     * @param key The expression guard key.
     * @param rootId The carried binding.
     * @returns true if an in-loop guard is visible.
     */
    function isGuardedInsideCarryingLoop(
      key: string,
      rootId: TSESTree.Identifier,
      use: TSESTree.Node
    ): boolean {
      const loop = getInnermostCarryingLoop(rootId, sourceCode);
      if (!loop) return false;
      if (loopTestCoversUse(key, use, loop)) return true;
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const scope = scopeStack[index];
        if (!isNodeWithin(scope.node, loop)) break;
        const count = scope.guards.get(key);
        if (count && count > 0) return true;
        if (!scope.isFunctionBoundary) continue;
        if (isSyncCallbackNode(scope.node)) continue;
        break;
      }
      return false;
    }

    /**
     * Records positive `isValid` checks in a `while` or `for` test so the
     * body is covered until the next await in that loop.
     *
     * @param test The loop test expression.
     */
    function registerLoopTestGuards(test: TSESTree.Expression) {
      const loop = test.parent;
      if (
        !loop ||
        (loop.type !== AST_NODE_TYPES.WhileStatement &&
          loop.type !== AST_NODE_TYPES.ForStatement)
      )
        return;
      loopTestGuards.set(
        loop,
        new Set(resolveGuardKeys(collectPositiveGuardTargets(test)))
      );
    }

    /**
     * Drops loop-test guards once an await/yield in the same function has
     * run. An await inside a nested function does not clear the outer loop.
     *
     * @param atNode The await or yield.
     */
    function clearLoopTestGuardsAt(atNode: TSESTree.Node) {
      let current: TSESTree.Node | undefined = atNode;
      while (current) {
        if (
          current.type === AST_NODE_TYPES.FunctionDeclaration ||
          current.type === AST_NODE_TYPES.FunctionExpression ||
          current.type === AST_NODE_TYPES.ArrowFunctionExpression
        )
          break;
        loopTestGuards.get(current)?.clear();
        current = current.parent;
      }
    }

    /**
     * Whether a `while`/`for` test inside `loop` checks `key` and `use` sits
     * in that loop's body (not the test itself).
     *
     * @param key The expression guard key.
     * @param use The reference being checked.
     * @param loop The carrying loop.
     * @returns true if the test still covers this use.
     */
    function loopTestCoversUse(
      key: string,
      use: TSESTree.Node,
      loop: TSESTree.Node
    ): boolean {
      let current: TSESTree.Node | undefined = use;
      while (current) {
        if (
          (current.type === AST_NODE_TYPES.WhileStatement ||
            current.type === AST_NODE_TYPES.ForStatement) &&
          isNodeWithin(current, loop) &&
          isNodeWithin(use, current.body) &&
          loopTestGuards.get(current)?.has(key)
        )
          return true;
        if (current === loop) break;
        current = current.parent;
      }
      return false;
    }

    /**
     * Whether `node` is `ancestor` or nested inside it.
     *
     * @param node The node to test.
     * @param ancestor The potential ancestor.
     * @returns true if `node` is within `ancestor`.
     */
    function isNodeWithin(
      node: TSESTree.Node,
      ancestor: TSESTree.Node
    ): boolean {
      let current: TSESTree.Node | undefined = node;
      while (current) {
        if (current === ancestor) return true;
        current = current.parent;
      }
      return false;
    }

    /**
     * Whether the callee is declared in a tracked Script API module.
     * Missing symbols are treated as native so a use is not silently dropped.
     *
     * @param node The call whose callee is inspected.
     * @returns true if the callee comes from a tracked module.
     */
    function isTrackedModuleCallee(node: TSESTree.CallExpression): boolean {
      const tsCallee = services.esTreeNodeToTSNodeMap.get(
        node.callee as never
      ) as ts.Node | undefined;
      if (!tsCallee) return true;
      let symbol = checker.getSymbolAtLocation(tsCallee);
      if (!symbol) return true;
      // ts.SymbolFlags.Alias. Type-only import of `typescript` has no runtime enum.
      if (symbol.flags & 2097152) {
        symbol = checker.getAliasedSymbol(symbol);
      }
      return symbolBelongsToTrackedModule(symbol);
    }

    /**
     * Whether this argument is handed to a parameter that does not carry a
     * Valid* brand. The callee (or its own lint) owns validation. Branded
     * parameters are not delegated: the callee trusts the handle.
     *
     * @param argument The call argument.
     * @returns true if the pass itself should not be reported.
     */
    function argumentDelegatesValidation(
      argument: TSESTree.CallExpressionArgument
    ): boolean {
      if (argument.type === AST_NODE_TYPES.SpreadElement) return false;
      const stripped = stripExpressionWrappers(argument);
      if (
        stripped.type !== AST_NODE_TYPES.Identifier &&
        stripped.type !== AST_NODE_TYPES.MemberExpression
      ) {
        return false;
      }
      const tsArg = services.esTreeNodeToTSNodeMap.get(argument as never) as
        | ts.Expression
        | undefined;
      if (!tsArg) return false;
      const contextual = checker.getContextualType(tsArg);
      if (!contextual) return false;
      return !typeHasPrevalidatedBrand(contextual);
    }

    function resolveGuardKeys(
      targets: TSESTree.LeftHandSideExpression[]
    ): string[] {
      const keys: string[] = [];

      for (const target of targets) {
        const typeName = getTrackedTypeName(target);
        if (!typeName) continue;

        const key = getExpressionKey(target);
        if (key) keys.push(key);
      }

      return keys;
    }

    function inspectReferenceUsage(expression: TSESTree.Expression): void {
      const node = stripExpressionWrappers(expression);

      if (
        node.type === AST_NODE_TYPES.Identifier ||
        node.type === AST_NODE_TYPES.ThisExpression ||
        node.type === AST_NODE_TYPES.Super
      ) {
        reportTrackedReferenceUsage(
          node as TSESTree.LeftHandSideExpression,
          expression
        );
        return;
      }

      if (node.type === AST_NODE_TYPES.ObjectExpression) {
        for (const property of node.properties) {
          if (property.type === AST_NODE_TYPES.SpreadElement) {
            inspectReferenceUsage(property.argument);
            continue;
          }

          inspectReferenceUsage(property.value as TSESTree.Expression);
        }
        return;
      }

      if (node.type === AST_NODE_TYPES.ArrayExpression) {
        for (const element of node.elements) {
          if (!element) continue;
          if (element.type === AST_NODE_TYPES.SpreadElement) {
            inspectReferenceUsage(element.argument);
            continue;
          }

          inspectReferenceUsage(element);
        }
      }
    }

    function reportTrackedReferenceUsage(
      expression: TSESTree.LeftHandSideExpression,
      reportNode: TSESTree.Node
    ) {
      const typeName = getTrackedTypeName(expression);
      if (!typeName) return;

      const key = getExpressionKey(expression);
      const rootInvalidated = isRootInvalidated(expression);

      // Outer guards do not cross deferred callbacks; sync nesting still sees
      // a revalidation (or initial brand guard) from the enclosing scope.
      if (!rootInvalidated && key && guardCoversUse(key, expression)) return;
      // A guard on the event object covers its branded members (`event.player`).
      // It does not cover an unbranded tracked member (`event.block`): that
      // handle has its own validity.
      if (
        !rootInvalidated &&
        !isUnbrandedBlock(expression) &&
        isBaseObjectGuardedAcrossSyncBoundaries(expression)
      )
        return;

      // Sync callbacks inside pre-validated event handlers may rely on the
      // callback-scope brand when the capture itself is not re-keyed.
      if (isGuardedAcrossSyncBoundaries(PREVALIDATED_SCOPE_GUARD)) {
        const rootId = getRootIdentifier(expression);
        if (
          rootId &&
          isFromOuterFunctionScope(rootId) &&
          isOnlyThroughSafeCallbacks(rootId)
        )
          return;
      }

      // Branded values are trusted in the current sync stretch:
      // - ephemeral call chains (`world.getAllPlayers()[0].kill()`) have no key
      // - member paths (`viewed.block`) never get a declaration guard, but the
      //   Valid* brand still means "known valid until await/yield"
      // Bound Valid* params/locals also start with a guard; await/yield clears
      // it and marks the root invalidated so a later use reports until recheck.
      // Deferred captures and for-of variables in awaiting loops still report.
      if (isPrevalidatedReference(expression)) {
        if (!key) return;
        if (!brandRequiresRevalidation(expression)) return;
      }

      if (!key) return;

      context.report({
        node: reportNode,
        messageId: 'missingIsValidCheck',
        data: {
          name: sourceCode.getText(expression),
          typeName,
        },
      });
    }

    function handleTrackedMemberUsage(node: TSESTree.MemberExpression) {
      if (isSafePropertyAccess(node)) return;
      const objectExpression = node.object as TSESTree.LeftHandSideExpression;
      reportTrackedReferenceUsage(objectExpression, objectExpression);
    }

    function isSafePropertyAccess(node: TSESTree.MemberExpression): boolean {
      const propertyName = getStaticPropertyName(node);
      if (!propertyName) return false;

      const objectExpression = node.object as TSESTree.LeftHandSideExpression;
      return getSafePropertiesForExpression(objectExpression).has(propertyName);
    }

    function getStaticPropertyName(
      node: TSESTree.MemberExpression
    ): string | null {
      if (!node.computed && node.property.type === AST_NODE_TYPES.Identifier)
        return node.property.name;
      if (
        node.computed &&
        node.property.type === AST_NODE_TYPES.Literal &&
        typeof node.property.value === 'string'
      )
        return node.property.value;
      return null;
    }

    function getSafePropertiesForExpression(
      expression: TSESTree.LeftHandSideExpression
    ): ReadonlySet<string> {
      const type = getTypeOfNode(expression);
      if (!type) return EMPTY_PROPERTY_SET;

      const collected = new Set<string>();
      collectSafeProperties(type, collected, new Set<ts.Type>());
      return collected;
    }

    function collectSafeProperties(
      type: ts.Type,
      collected: Set<string>,
      seen: Set<ts.Type>
    ): void {
      if (seen.has(type)) return;
      seen.add(type);

      if ('types' in type && Array.isArray(type.types)) {
        for (const subType of type.types as ts.Type[])
          collectSafeProperties(subType, collected, seen);
        return;
      }

      const symbol = type.aliasSymbol ?? type.getSymbol();
      if (symbol) {
        const safeForType = options.safeProperties.get(symbol.getName());
        if (safeForType && symbolBelongsToTrackedModule(symbol))
          for (const property of safeForType) collected.add(property);
      }

      for (const baseType of getBaseTypes(type))
        collectSafeProperties(baseType, collected, seen);
    }

    function isFromOuterFunctionScope(
      identifier: TSESTree.Identifier
    ): boolean {
      return isFromOuterFunctionScopeShared(identifier, sourceCode);
    }

    function isOnlyThroughSafeCallbacks(
      identifier: TSESTree.Identifier
    ): boolean {
      return isOnlyThroughSafeCallbacksShared(identifier, sourceCode);
    }

    function branchGuaranteesEarlyExit(
      statement: TSESTree.Statement | null | undefined
    ): boolean {
      if (!statement) return false;

      if (
        statement.type === AST_NODE_TYPES.ReturnStatement ||
        statement.type === AST_NODE_TYPES.ThrowStatement ||
        statement.type === AST_NODE_TYPES.ContinueStatement ||
        statement.type === AST_NODE_TYPES.BreakStatement
      ) {
        return true;
      }

      if (statement.type === AST_NODE_TYPES.BlockStatement) {
        const lastStatement = statement.body[statement.body.length - 1];
        return branchGuaranteesEarlyExit(lastStatement);
      }

      return false;
    }

    /**
     * Whether a branch exits the current function rather than only its loop.
     *
     * @param statement The branch statement to inspect.
     * @returns true when the branch always returns or throws.
     */
    function branchGuaranteesFunctionExit(
      statement: TSESTree.Statement | null | undefined
    ): boolean {
      if (!statement) return false;

      if (
        statement.type === AST_NODE_TYPES.ReturnStatement ||
        statement.type === AST_NODE_TYPES.ThrowStatement
      ) {
        return true;
      }

      if (statement.type === AST_NODE_TYPES.BlockStatement) {
        return branchGuaranteesFunctionExit(
          statement.body[statement.body.length - 1]
        );
      }

      return false;
    }

    function collectPositiveGuardTargets(
      expression: TSESTree.Expression
    ): TSESTree.LeftHandSideExpression[] {
      const node = stripExpressionWrappers(expression);

      if (
        node.type === AST_NODE_TYPES.MemberExpression &&
        isIsValidMember(node)
      ) {
        return [node.object as TSESTree.LeftHandSideExpression];
      }

      const typeGuardTarget = getValidTypeGuardTarget(node);
      if (typeGuardTarget) return [typeGuardTarget];

      if (
        node.type === AST_NODE_TYPES.LogicalExpression &&
        node.operator === '&&'
      ) {
        return [
          ...collectPositiveGuardTargets(node.left),
          ...collectPositiveGuardTargets(node.right),
        ];
      }

      if (node.type === AST_NODE_TYPES.BinaryExpression) {
        if (isStrictEqualityOperator(node.operator)) {
          if (isTruthyLiteral(node.right)) {
            const target = getIsValidTarget(node.left);
            if (target) return [target];
          }
          if (isTruthyLiteral(node.left)) {
            const target = getIsValidTarget(node.right);
            if (target) return [target];
          }
        }
        if (isInequalityOperator(node.operator)) {
          if (isFalsyLiteral(node.right)) {
            const target = getIsValidTarget(node.left);
            if (target) return [target];
          }
          if (isFalsyLiteral(node.left)) {
            const target = getIsValidTarget(node.right);
            if (target) return [target];
          }
        }
      }

      return [];
    }

    /**
     * Collects positive guards established after the last await/yield in an
     * `&&` chain. Guards established before that boundary cannot protect later
     * operands, while a guard evaluated after it remains valid.
     *
     * @param expression The condition or left operand to inspect.
     * @returns guard targets still valid at the expression's end.
     */
    function collectPositiveGuardTargetsAfterLastInvalidation(
      expression: TSESTree.Expression
    ): TSESTree.LeftHandSideExpression[] {
      const node = stripExpressionWrappers(expression);
      if (
        node.type !== AST_NODE_TYPES.LogicalExpression ||
        node.operator !== '&&'
      ) {
        return subtreeContainsAwait(node)
          ? []
          : collectPositiveGuardTargets(node);
      }

      if (subtreeContainsAwait(node.right)) {
        return collectPositiveGuardTargetsAfterLastInvalidation(node.right);
      }

      const leftTargets = subtreeContainsAwait(node.left)
        ? collectPositiveGuardTargetsAfterLastInvalidation(node.left)
        : collectPositiveGuardTargets(node.left);
      return [...leftTargets, ...collectPositiveGuardTargets(node.right)];
    }

    function collectNegativeGuardTargets(
      expression: TSESTree.Expression
    ): TSESTree.LeftHandSideExpression[] {
      const node = stripExpressionWrappers(expression);

      if (
        node.type === AST_NODE_TYPES.UnaryExpression &&
        node.operator === '!'
      ) {
        const target = getIsValidTarget(node.argument);
        if (target) return [target];
      }

      if (
        node.type === AST_NODE_TYPES.LogicalExpression &&
        node.operator === '||'
      ) {
        return [
          ...collectNegativeGuardTargets(node.left),
          ...collectNegativeGuardTargets(node.right),
        ];
      }

      if (node.type === AST_NODE_TYPES.BinaryExpression) {
        if (isStrictEqualityOperator(node.operator)) {
          if (isFalsyLiteral(node.right)) {
            const target = getIsValidTarget(node.left);
            if (target) return [target];
          }
          if (isFalsyLiteral(node.left)) {
            const target = getIsValidTarget(node.right);
            if (target) return [target];
          }
        }
        if (isInequalityOperator(node.operator)) {
          if (isTruthyLiteral(node.right)) {
            const target = getIsValidTarget(node.left);
            if (target) return [target];
          }
          if (isTruthyLiteral(node.left)) {
            const target = getIsValidTarget(node.right);
            if (target) return [target];
          }
        }
      }

      return [];
    }

    function getIsValidTarget(
      expression: TSESTree.Expression | TSESTree.PrivateIdentifier
    ): TSESTree.LeftHandSideExpression | null {
      if (expression.type === AST_NODE_TYPES.PrivateIdentifier) return null;

      const node = stripExpressionWrappers(expression);

      if (
        node.type === AST_NODE_TYPES.MemberExpression &&
        isIsValidMember(node)
      ) {
        return node.object as TSESTree.LeftHandSideExpression;
      }

      const typeGuardTarget = getValidTypeGuardTarget(node);
      if (typeGuardTarget) return typeGuardTarget;

      return null;
    }

    function getValidTypeGuardTarget(
      expression: TSESTree.Expression
    ): TSESTree.LeftHandSideExpression | null {
      const node = stripExpressionWrappers(expression);
      if (node.type !== AST_NODE_TYPES.CallExpression) return null;

      const tsNode = services.esTreeNodeToTSNodeMap.get(node as never) as
        | ts.Node
        | undefined;
      if (!tsNode) return null;

      const signature = checker.getResolvedSignature(
        tsNode as ts.CallExpression
      );
      if (!signature) return null;

      const predicate = checker.getTypePredicateOfSignature(signature);
      if (!predicate || !predicate.type) return null;
      if (
        predicate.parameterIndex === undefined ||
        predicate.parameterIndex === null
      )
        return null;

      if (!hasValidReferenceBrand(predicate.type)) return null;

      const argIndex = predicate.parameterIndex as number;
      if (argIndex < 0 || argIndex >= node.arguments.length) return null;

      const arg = node.arguments[argIndex];
      if (arg.type === AST_NODE_TYPES.SpreadElement) return null;

      const argNode = stripExpressionWrappers(arg);
      if (
        argNode.type === AST_NODE_TYPES.Identifier ||
        argNode.type === AST_NODE_TYPES.MemberExpression
      ) {
        return argNode as TSESTree.LeftHandSideExpression;
      }

      return null;
    }

    function getValidTypeGuardArgIndex(
      node: TSESTree.CallExpression
    ): number | null {
      const tsNode = services.esTreeNodeToTSNodeMap.get(node as never) as
        | ts.Node
        | undefined;
      if (!tsNode) return null;

      const signature = checker.getResolvedSignature(
        tsNode as ts.CallExpression
      );
      if (!signature) return null;

      const predicate = checker.getTypePredicateOfSignature(signature);
      if (!predicate || !predicate.type) return null;
      if (
        predicate.parameterIndex === undefined ||
        predicate.parameterIndex === null
      )
        return null;

      if (!hasValidReferenceBrand(predicate.type)) return null;

      return predicate.parameterIndex as number;
    }

    function getTrackedTypeName(
      node: TSESTree.LeftHandSideExpression
    ): string | null {
      const type = getTypeOfNode(node);
      if (!type) return null;

      return getTrackedTypeNameFromType(type);
    }

    function getTrackedTypeNameFromType(type: ts.Type): string | null {
      return findTrackedTypeName(type, new Set<ts.Type>());
    }

    /**
     * Resolves the first tracked type name for a type, walking unions and the
     * full base-type hierarchy so that subclasses (e.g. `Player`,
     * `EntityHealthComponent`) match a tracked base entry (e.g. `Entity`,
     * `Component`).
     *
     * @param type The TypeScript type to inspect.
     * @param seen Types already visited, to guard against cyclic hierarchies.
     * @returns the matched tracked type name, or null if none applies.
     */
    function findTrackedTypeName(
      type: ts.Type,
      seen: Set<ts.Type>
    ): string | null {
      if (seen.has(type)) return null;
      seen.add(type);

      if ('types' in type && Array.isArray(type.types)) {
        for (const subType of type.types as ts.Type[]) {
          const match = findTrackedTypeName(subType, seen);
          if (match) return match;
        }
        return null;
      }

      const symbol = type.aliasSymbol ?? type.getSymbol();
      if (
        symbol &&
        options.trackedTypes.has(symbol.getName()) &&
        symbolBelongsToTrackedModule(symbol)
      )
        return symbol.getName();

      for (const baseType of getBaseTypes(type)) {
        const match = findTrackedTypeName(baseType, seen);
        if (match) return match;
      }

      return null;
    }

    /**
     * Determines whether a symbol is declared in one of the tracked modules
     * (matched by ambient module name or `node_modules/<module>/` path).
     *
     * @param symbol The symbol whose declarations are inspected.
     * @returns true if the symbol originates from a tracked module.
     */
    function symbolBelongsToTrackedModule(symbol: ts.Symbol): boolean {
      const declarations = symbol.getDeclarations();
      if (!declarations?.length) return false;

      return declarations.some(declaration => {
        let parent = declaration.parent;
        while (parent) {
          if (
            'name' in parent &&
            parent.name &&
            typeof (parent.name as { text?: unknown }).text === 'string'
          ) {
            const modName = (parent.name as { text: string }).text;
            if (options.trackedModules.includes(modName)) return true;
          }
          parent = parent.parent;
        }
        const fileName = declaration.getSourceFile().fileName;
        return options.trackedModules.some(moduleName => {
          const nodeModulesPattern = new RegExp(
            `[\\\\/]node_modules[\\\\/]${moduleName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]`
          );
          return nodeModulesPattern.test(fileName);
        });
      });
    }

    /**
     * Returns the base types (superclasses and implemented interfaces) of a
     * type, or an empty array when the type is not an interface/class type.
     *
     * @param type The type whose base types are requested.
     * @returns the resolved base types.
     */
    function getBaseTypes(type: ts.Type): readonly ts.Type[] {
      const interfaceType = type as ts.InterfaceType;
      return interfaceType.getBaseTypes?.() ?? [];
    }

    function getTypeOfNode(
      node: TSESTree.LeftHandSideExpression
    ): ts.Type | null {
      return getTypeOfNodeShared(node, services, checker);
    }

    function getExpressionKey(
      expression: TSESTree.LeftHandSideExpression
    ): string | null {
      const node = stripLeftHandSideWrappers(expression);

      if (node.type === AST_NODE_TYPES.Identifier) return node.name;
      if (node.type === AST_NODE_TYPES.ThisExpression) return 'this';
      if (node.type === AST_NODE_TYPES.Super) return 'super';
      if (node.type !== AST_NODE_TYPES.MemberExpression) return null;

      const objectKey = getExpressionKey(
        node.object as TSESTree.LeftHandSideExpression
      );
      if (!objectKey) return null;

      if (node.computed) {
        return `${objectKey}[${sourceCode.getText(node.property)}]`;
      }

      if (node.property.type === AST_NODE_TYPES.Identifier) {
        return `${objectKey}.${node.property.name}`;
      }

      const property = node.property as { type: string; name?: string };
      if (property.type === 'PrivateIdentifier' && property.name) {
        return `${objectKey}.#${property.name}`;
      }

      return null;
    }

    function isStrictEqualityOperator(
      operator: TSESTree.BinaryExpression['operator']
    ): boolean {
      return operator === '===' || operator === '==';
    }

    function isInequalityOperator(
      operator: TSESTree.BinaryExpression['operator']
    ): boolean {
      return operator === '!==' || operator === '!=';
    }

    function isTruthyLiteral(
      expression: TSESTree.Expression | TSESTree.PrivateIdentifier
    ): boolean {
      if (expression.type === AST_NODE_TYPES.PrivateIdentifier) return false;

      const node = stripExpressionWrappers(expression);
      return node.type === AST_NODE_TYPES.Literal && node.value === true;
    }

    function isFalsyLiteral(
      expression: TSESTree.Expression | TSESTree.PrivateIdentifier
    ): boolean {
      if (expression.type === AST_NODE_TYPES.PrivateIdentifier) return false;

      const node = stripExpressionWrappers(expression);
      return node.type === AST_NODE_TYPES.Literal && node.value === false;
    }
  },
});

export default requireIsValidCheck;
