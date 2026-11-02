import {
  AST_NODE_TYPES,
  ESLintUtils,
  type TSESTree,
} from '@typescript-eslint/utils';

import {
  branchGuaranteesEarlyExit,
  branchGuaranteesFunctionExit,
  createRule,
  DEFAULT_DISCONNECTED_MODULES,
  getCalleeSymbol,
  getExpressionKey,
  getIsValidCallReceiver,
  isIsValidMember,
  isSyncCallbackNode,
  stripExpressionWrappers,
  subtreeContainsAwait,
  symbolBelongsToTrackedModule,
  symbolThrowsDisconnectedError,
} from '../utils';

type RuleOptions = [
  {
    trackedModules?: string[];
  },
];

type MessageIds = 'missingIsValidCall';

interface ScopeInfo {
  node: TSESTree.Node;
  guards: Map<string, number>;
  isFunctionBoundary: boolean;
  /** Identifier → canonical expression key (function-boundary scopes only). */
  aliases?: Map<string, string>;
}

interface PendingAfterIf {
  keys: string[];
  awaitSensitiveBranch: 'consequent' | 'alternate' | null;
}

/**
 * Ensures methods that throw `DisconnectedError` are preceded by
 * `receiver.isValid()` in the same synchronous scope. The guard is a call:
 * `AsyncPlayerJoinBeforeEvent.isValid` is a method, and a bare property read
 * is the function object (always truthy).
 */
export const requireIsValidCallCheck = createRule<RuleOptions, MessageIds>({
  name: 'require-is-valid-call-check',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Ensure methods that throw DisconnectedError are preceded by receiver.isValid() in the same synchronous scope.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          trackedModules: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Modules whose methods are checked (default: @minecraft/server and @minecraft/server-admin).',
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missingIsValidCall:
        "'{{api}}' can throw DisconnectedError. Check '{{receiver}}.isValid()' in the same synchronous scope first.",
    },
  },
  defaultOptions: [
    {
      trackedModules: [...DEFAULT_DISCONNECTED_MODULES],
    },
  ],
  create(context, [rawOptions = {} as RuleOptions[0]]) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();
    const sourceCode = context.sourceCode;
    const getText = (node: TSESTree.Node): string => sourceCode.getText(node);

    const trackedModules = rawOptions.trackedModules?.length
      ? rawOptions.trackedModules
      : [...DEFAULT_DISCONNECTED_MODULES];

    const scopeStack: ScopeInfo[] = [];
    const pendingGuardsAfterIf = new WeakMap<
      TSESTree.IfStatement,
      PendingAfterIf[]
    >();
    const savedGuardsBeforeIf = new WeakMap<TSESTree.IfStatement, string[]>();
    const expressionGuardStack: {
      node: TSESTree.Node;
      keys: string[];
    }[] = [];

    return {
      Program(node) {
        pushScope(node, true);
      },
      'Program:exit'(node) {
        popScope(node);
      },
      FunctionDeclaration(node) {
        pushScope(node, true);
      },
      'FunctionDeclaration:exit'(node) {
        popScope(node);
      },
      FunctionExpression(node) {
        pushScope(node, true);
      },
      'FunctionExpression:exit'(node) {
        popScope(node);
      },
      ArrowFunctionExpression(node) {
        pushScope(node, true);
      },
      'ArrowFunctionExpression:exit'(node) {
        popScope(node);
      },
      BlockStatement(node) {
        pushScope(node, false);
        addBranchGuardsForIfChild(node);
      },
      'BlockStatement:exit'(node) {
        popScope(node);
      },
      VariableDeclarator(node) {
        recordAliases(node);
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
          if (keys.size > 0) savedGuardsBeforeIf.set(node, [...keys]);
        }

        const negativeKeys = collectNegativeReceivers(node.test);
        if (
          negativeKeys.length > 0 &&
          branchGuaranteesEarlyExit(node.consequent)
        ) {
          appendPendingAfterIf(node, {
            keys: negativeKeys,
            awaitSensitiveBranch: node.alternate ? 'alternate' : null,
          });
        }

        const positiveKeys = collectPositiveReceivers(node.test);
        if (
          positiveKeys.length > 0 &&
          branchGuaranteesEarlyExit(node.alternate)
        ) {
          appendPendingAfterIf(node, {
            keys: positiveKeys,
            awaitSensitiveBranch: 'consequent',
          });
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
        const keys = collectPositiveReceivers(parent.left);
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
        const keys = collectPositiveReceivers(parent.test);
        if (!keys.length) return;
        addGuardsToCurrentScope(keys);
        expressionGuardStack.push({ node: parent, keys });
      },
      'ConditionalExpression > .consequent:exit'(node: TSESTree.Expression) {
        const parent = node.parent;
        if (!parent || parent.type !== AST_NODE_TYPES.ConditionalExpression)
          return;
        popExpressionGuards(parent);
      },
      'ConditionalExpression:exit'(node: TSESTree.ConditionalExpression) {
        popExpressionGuards(node);
      },
      'AwaitExpression:exit'(node: TSESTree.AwaitExpression) {
        invalidateAllGuards(node);
      },
      'YieldExpression:exit'(node: TSESTree.YieldExpression) {
        invalidateAllGuards(node);
      },
      CallExpression(node) {
        checkDisconnectedCall(node);
      },
    };

    /**
     * Reports a call whose symbol documents `DisconnectedError` when the
     * receiver has no live `isValid()` proof.
     *
     * @param node The call expression to inspect.
     */
    function checkDisconnectedCall(node: TSESTree.CallExpression): void {
      if (node.callee.type !== AST_NODE_TYPES.MemberExpression) return;
      if (isIsValidMember(node.callee)) return;

      const symbol = getCalleeSymbol(node, services, checker);
      if (!symbol) return;
      if (!symbolBelongsToTrackedModule(symbol, trackedModules)) return;
      if (!symbolThrowsDisconnectedError(symbol, checker)) return;

      const receiver = node.callee.object as TSESTree.LeftHandSideExpression;
      const receiverKey = resolveKey(getExpressionKey(receiver, getText));
      const apiName = sourceCode.getText(node.callee);
      const receiverText = sourceCode.getText(receiver);

      if (!receiverKey || !isGuardedAcrossSyncBoundaries(receiverKey)) {
        context.report({
          node,
          messageId: 'missingIsValidCall',
          data: { api: apiName, receiver: receiverText },
        });
      }
    }

    /**
     * Records `const event = ctx` so a check on one name covers the other.
     *
     * @param node The variable declarator.
     */
    function recordAliases(node: TSESTree.VariableDeclarator): void {
      if (!node.init || node.id.type !== AST_NODE_TYPES.Identifier) return;
      const aliases = getCurrentAliases();
      if (!aliases) return;
      const initKey = getExpressionKey(
        node.init as TSESTree.LeftHandSideExpression,
        getText
      );
      if (initKey) aliases.set(node.id.name, initKey);
    }

    /**
     * @returns the alias map for the innermost function scope, or null.
     */
    function getCurrentAliases(): Map<string, string> | null {
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const aliases = scopeStack[index].aliases;
        if (aliases) return aliases;
      }
      return null;
    }

    /**
     * Resolves an expression key through local aliases (`event` → `ctx`).
     *
     * @param key The raw expression key, or null.
     * @returns the canonical key, or null.
     */
    function resolveKey(key: string | null): string | null {
      if (!key) return null;
      const aliases = getCurrentAliases();
      if (!aliases) return key;

      let current = key;
      for (let i = 0; i < 8; i++) {
        if (aliases.has(current)) {
          current = aliases.get(current)!;
          continue;
        }
        const rootEnd = Math.min(
          ...[current.indexOf('.'), current.indexOf('[')]
            .filter(n => n >= 0)
            .concat(current.length)
        );
        const root = current.slice(0, rootEnd);
        if (root !== current && aliases.has(root)) {
          current = aliases.get(root)! + current.slice(root.length);
          continue;
        }
        break;
      }
      return current;
    }

    /**
     * @param expression Condition expression.
     * @returns receivers of truthy `x.isValid()` checks.
     */
    function collectPositiveReceivers(
      expression: TSESTree.Expression
    ): string[] {
      const node = stripExpressionWrappers(expression);
      const receiver = getIsValidCallReceiver(node);
      if (receiver) {
        const key = resolveKey(getExpressionKey(receiver, getText));
        return key ? [key] : [];
      }
      if (
        node.type === AST_NODE_TYPES.LogicalExpression &&
        node.operator === '&&'
      ) {
        return [
          ...collectPositiveReceivers(node.left),
          ...collectPositiveReceivers(node.right),
        ];
      }
      return [];
    }

    /**
     * @param expression Condition expression.
     * @returns receivers of falsy `!x.isValid()` checks.
     */
    function collectNegativeReceivers(
      expression: TSESTree.Expression
    ): string[] {
      const node = stripExpressionWrappers(expression);
      if (
        node.type === AST_NODE_TYPES.UnaryExpression &&
        node.operator === '!'
      ) {
        const receiver = getIsValidCallReceiver(node.argument);
        if (!receiver) return [];
        const key = resolveKey(getExpressionKey(receiver, getText));
        return key ? [key] : [];
      }
      if (
        node.type === AST_NODE_TYPES.LogicalExpression &&
        node.operator === '||'
      ) {
        return [
          ...collectNegativeReceivers(node.left),
          ...collectNegativeReceivers(node.right),
        ];
      }
      return [];
    }

    function pushScope(node: TSESTree.Node, isFunctionBoundary: boolean): void {
      scopeStack.push({
        node,
        guards: new Map(),
        isFunctionBoundary,
        aliases: isFunctionBoundary ? new Map() : undefined,
      });
    }

    function popScope(node: TSESTree.Node): void {
      const scope = scopeStack[scopeStack.length - 1];
      if (scope?.node === node) scopeStack.pop();
    }

    /**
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

    function addGuardsToCurrentScope(keys: string[]): void {
      const scope = scopeStack[scopeStack.length - 1];
      if (!scope) return;
      for (const key of keys) {
        const resolved = resolveKey(key);
        if (!resolved) continue;
        const count = scope.guards.get(resolved) ?? 0;
        scope.guards.set(resolved, count + 1);
      }
    }

    /**
     * @param keys The expression guard keys to remove.
     */
    function removeGuardsFromCurrentScope(keys: string[]): void {
      const scope = scopeStack[scopeStack.length - 1];
      if (!scope) return;
      for (const key of keys) {
        const resolved = resolveKey(key);
        if (!resolved) continue;
        const count = scope.guards.get(resolved) ?? 0;
        if (count <= 1) scope.guards.delete(resolved);
        else scope.guards.set(resolved, count - 1);
      }
    }

    /**
     * @param node The logical or conditional expression that owned the guards.
     */
    function popExpressionGuards(node: TSESTree.Node): void {
      const top = expressionGuardStack[expressionGuardStack.length - 1];
      if (!top || top.node !== node) return;
      expressionGuardStack.pop();
      removeGuardsFromCurrentScope(top.keys);
    }

    /**
     * @param node The if-branch statement (block or inline).
     */
    function addBranchGuardsForIfChild(node: TSESTree.Node): void {
      const parent = node.parent;
      if (!parent || parent.type !== AST_NODE_TYPES.IfStatement) return;

      if (parent.consequent === node) {
        addGuardsToCurrentScope(collectPositiveReceivers(parent.test));
        return;
      }

      if (parent.alternate === node) {
        const saved = savedGuardsBeforeIf.get(parent);
        if (saved) {
          addGuardsToCurrentScope(saved);
          savedGuardsBeforeIf.delete(parent);
        }
        addGuardsToCurrentScope(collectNegativeReceivers(parent.test));
      }
    }

    /**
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
     * @param node The inline if-branch statement.
     */
    function enterInlineIfBranch(node: TSESTree.Node): void {
      if (!isInlineIfBranch(node)) return;
      pushScope(node, false);
      addBranchGuardsForIfChild(node);
    }

    /**
     * @param node The inline if-branch statement.
     */
    function exitInlineIfBranch(node: TSESTree.Node): void {
      if (!isInlineIfBranch(node)) return;
      popScope(node);
    }

    /**
     * Clears live guards after an await/yield. Awaits in always-exiting if
     * branches only clear that branch's scopes.
     *
     * @param atNode The await/yield that triggered invalidation.
     */
    function invalidateAllGuards(atNode: TSESTree.Node): void {
      const exitingBranch = findAlwaysExitingIfBranch(atNode);

      if (exitingBranch) {
        let clearScope = true;
        for (let index = scopeStack.length - 1; index >= 0; index--) {
          const scope = scopeStack[index];
          if (clearScope) scope.guards.clear();
          if (scope.node === exitingBranch) clearScope = false;
          if (scope.isFunctionBoundary) break;
        }
        expressionGuardStack.length = 0;
        return;
      }

      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const scope = scopeStack[index];
        scope.guards.clear();
        if (scope.isFunctionBoundary) break;
      }
      expressionGuardStack.length = 0;
    }

    /**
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
     * Whether `key` is guarded without crossing a deferred function boundary.
     * Sync callbacks are transparent.
     *
     * @param key The receiver key to look up.
     * @returns true if a live guard is visible across sync-only boundaries.
     */
    function isGuardedAcrossSyncBoundaries(key: string): boolean {
      const resolved = resolveKey(key) ?? key;
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const scope = scopeStack[index];
        const count = scope.guards.get(resolved);
        if (count && count > 0) return true;
        if (!scope.isFunctionBoundary) continue;
        if (isSyncCallbackNode(scope.node)) continue;
        break;
      }
      return false;
    }
  },
});

export default requireIsValidCallCheck;
