import {
  AST_NODE_TYPES,
  ESLintUtils,
  type TSESTree,
} from '@typescript-eslint/utils';

import {
  branchGuaranteesEarlyExit,
  branchGuaranteesFunctionExit,
  collectNegativeChunkGuardKeys,
  collectPositiveChunkGuardKeys,
  CHUNK_GUARD_KEY_SEPARATOR,
  collectPositiveChunkGuardKeysAfterLastInvalidation,
  createRule,
  DEFAULT_TRACKED_MODULES,
  DIMENSION_TYPE_NAME,
  getCalleeSymbol,
  getExpressionKey,
  getLocationProofKey,
  getTypeOfNode,
  getVector3ParameterIndexes,
  isIsValidMember,
  isSyncCallbackNode,
  makeBlockHandleChunkGuardKey,
  makeChunkGuardKey,
  stripExpressionWrappers,
  subtreeContainsAwait,
  symbolBelongsToTrackedModule,
  symbolThrowsLocationInUnloadedChunkError,
  typeHasName,
} from '../utils';

type RuleOptions = [
  {
    trackedModules?: string[];
  },
];

type MessageIds = 'missingChunkLoadedCheck';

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
 * Ensures `Dimension` APIs that throw `LocationInUnloadedChunkError` are
 * preceded by a matching `dimension.isChunkLoaded(location)` check in the
 * same synchronous scope.
 */
export const requireChunkLoadedCheck = createRule<RuleOptions, MessageIds>({
  name: 'require-chunk-loaded-check',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Ensure Dimension location APIs are preceded by an isChunkLoaded check for the same dimension and location.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          trackedModules: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Modules whose Dimension APIs are checked (default: @minecraft/server).',
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missingChunkLoadedCheck:
        "'{{api}}' can throw LocationInUnloadedChunkError. Check '{{dimension}}.isChunkLoaded({{location}})' in the same synchronous scope first.",
    },
  },
  defaultOptions: [
    {
      trackedModules: [...DEFAULT_TRACKED_MODULES],
    },
  ],
  create(context, [rawOptions = {} as RuleOptions[0]]) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();
    const sourceCode = context.sourceCode;
    const getText = (node: TSESTree.Node): string => sourceCode.getText(node);

    const trackedModules = rawOptions.trackedModules?.length
      ? rawOptions.trackedModules
      : [...DEFAULT_TRACKED_MODULES];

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

        const negativeKeys = collectAllNegativeKeys(node.test);
        if (
          negativeKeys.length > 0 &&
          branchGuaranteesEarlyExit(node.consequent)
        ) {
          appendPendingAfterIf(node, {
            keys: negativeKeys,
            awaitSensitiveBranch: node.alternate ? 'alternate' : null,
          });
        }

        const positiveKeys = collectAllPositiveKeys(node.test);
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
        const keys = canonicalizeKeys(
          collectPositiveChunkGuardKeysAfterLastInvalidation(
            parent.left,
            getText
          )
        );
        const blockKeys = collectBlockIsValidChunkKeys(parent.left, true);
        const all = [...keys, ...blockKeys];
        if (!all.length) return;
        addGuardsToCurrentScope(all);
        expressionGuardStack.push({ node: parent, keys: all });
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
        const keys = canonicalizeKeys(
          collectPositiveChunkGuardKeysAfterLastInvalidation(
            parent.test,
            getText
          )
        );
        const blockKeys = collectBlockIsValidChunkKeys(parent.test, true);
        const all = [...keys, ...blockKeys];
        if (!all.length) return;
        addGuardsToCurrentScope(all);
        expressionGuardStack.push({ node: parent, keys: all });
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
        checkChunkSensitiveCall(node);
      },
    };

    /**
     * Reports when a Dimension API that throws LocationInUnloadedChunkError is
     * called without a matching isChunkLoaded proof for each Vector3 argument.
     *
     * @param node The call expression to inspect.
     */
    function checkChunkSensitiveCall(node: TSESTree.CallExpression): void {
      if (node.callee.type !== AST_NODE_TYPES.MemberExpression) return;

      const receiver = node.callee.object as TSESTree.LeftHandSideExpression;
      const receiverType = getTypeOfNode(receiver, services, checker);
      if (!receiverType || !typeHasName(receiverType, DIMENSION_TYPE_NAME))
        return;

      const symbol = getCalleeSymbol(node, services, checker);
      if (!symbol) return;
      if (!symbolBelongsToTrackedModule(symbol, trackedModules)) return;
      if (!symbolThrowsLocationInUnloadedChunkError(symbol, checker)) return;

      const vectorIndexes = getVector3ParameterIndexes(symbol, checker);
      if (!vectorIndexes.length) return;

      const dimensionKey = resolveKey(getExpressionKey(receiver, getText));
      const apiName = sourceCode.getText(node.callee);

      for (const index of vectorIndexes) {
        const argument = node.arguments[index];
        if (!argument || argument.type === AST_NODE_TYPES.SpreadElement)
          continue;

        const locationKey = resolveKey(getLocationProofKey(argument, getText));
        const locationText = sourceCode.getText(argument);
        const dimensionText = sourceCode.getText(receiver);

        if (!dimensionKey || !locationKey) {
          context.report({
            node,
            messageId: 'missingChunkLoadedCheck',
            data: {
              api: apiName,
              dimension: dimensionText,
              location: locationText,
            },
          });
          continue;
        }

        const guardKey = makeChunkGuardKey(dimensionKey, locationKey);
        if (isGuardedAcrossSyncBoundaries(guardKey)) continue;

        context.report({
          node,
          messageId: 'missingChunkLoadedCheck',
          data: {
            api: apiName,
            dimension: dimensionText,
            location: locationText,
          },
        });
      }
    }

    /**
     * Records `const loc = entity.location` / `const { dimension, location } =
     * block` aliases on the current function-boundary scope.
     *
     * @param node The variable declarator.
     */
    function recordAliases(node: TSESTree.VariableDeclarator): void {
      if (!node.init) return;
      const aliases = getCurrentAliases();
      if (!aliases) return;

      if (node.id.type === AST_NODE_TYPES.Identifier) {
        const initKey = getLocationProofKey(node.init, getText);
        if (initKey) aliases.set(node.id.name, initKey);
        return;
      }

      if (node.id.type !== AST_NODE_TYPES.ObjectPattern) return;
      const objectKey = getExpressionKey(
        node.init as TSESTree.LeftHandSideExpression,
        getText
      );
      if (!objectKey) return;

      for (const prop of node.id.properties) {
        if (prop.type !== AST_NODE_TYPES.Property) continue;
        if (prop.key.type !== AST_NODE_TYPES.Identifier) continue;
        if (prop.value.type !== AST_NODE_TYPES.Identifier) continue;
        aliases.set(prop.value.name, `${objectKey}.${prop.key.name}`);
      }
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
     * Resolves an expression key through local aliases (`location` →
     * `entity.location`).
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
     * @param keys Guard keys to canonicalize through aliases.
     * @returns resolved unique keys.
     */
    function canonicalizeKeys(keys: string[]): string[] {
      const result: string[] = [];
      for (const key of keys) {
        const sep = key.indexOf(CHUNK_GUARD_KEY_SEPARATOR);
        if (sep < 0) {
          const resolved = resolveKey(key);
          if (resolved) result.push(resolved);
          continue;
        }
        const dim = resolveKey(key.slice(0, sep));
        const loc = resolveKey(
          key.slice(sep + CHUNK_GUARD_KEY_SEPARATOR.length)
        );
        if (dim && loc) result.push(makeChunkGuardKey(dim, loc));
      }
      return result;
    }

    /**
     * @param expression Condition expression.
     * @returns positive chunk-guard keys (incl. Block.isValid / isLoadedBlock).
     */
    function collectAllPositiveKeys(expression: TSESTree.Expression): string[] {
      return [
        ...canonicalizeKeys(collectPositiveChunkGuardKeys(expression, getText)),
        ...collectBlockIsValidChunkKeys(expression, true),
      ];
    }

    /**
     * @param expression Condition expression.
     * @returns negative chunk-guard keys (incl. Block.isValid / isLoadedBlock).
     */
    function collectAllNegativeKeys(expression: TSESTree.Expression): string[] {
      return [
        ...canonicalizeKeys(collectNegativeChunkGuardKeys(expression, getText)),
        ...collectBlockIsValidChunkKeys(expression, false),
      ];
    }

    /**
     * Collects chunk proofs implied by `block.isValid` when `block` is a
     * `Block` handle (invalid when its chunk unloads).
     *
     * @param expression Condition expression.
     * @param positive When true, collect truthy-path targets; else falsy-path.
     * @returns canonical chunk-guard keys.
     */
    function collectBlockIsValidChunkKeys(
      expression: TSESTree.Expression,
      positive: boolean
    ): string[] {
      const targets = positive
        ? collectIsValidTargetsPositive(expression)
        : collectIsValidTargetsNegative(expression);
      const keys: string[] = [];
      for (const target of targets) {
        const type = getTypeOfNode(target, services, checker);
        if (!type || !typeHasName(type, 'Block')) continue;
        const blockKey = resolveKey(getExpressionKey(target, getText));
        if (!blockKey) continue;
        keys.push(makeBlockHandleChunkGuardKey(blockKey));
      }
      return keys;
    }

    /**
     * @param expression Condition expression.
     * @returns targets of truthy `x.isValid` checks.
     */
    function collectIsValidTargetsPositive(
      expression: TSESTree.Expression
    ): TSESTree.LeftHandSideExpression[] {
      const node = stripExpressionWrappers(expression);
      if (
        node.type === AST_NODE_TYPES.MemberExpression &&
        isIsValidMember(node)
      ) {
        return [node.object as TSESTree.LeftHandSideExpression];
      }
      if (
        node.type === AST_NODE_TYPES.LogicalExpression &&
        node.operator === '&&'
      ) {
        return [
          ...collectIsValidTargetsPositive(node.left),
          ...collectIsValidTargetsPositive(node.right),
        ];
      }
      return [];
    }

    /**
     * @param expression Condition expression.
     * @returns targets of falsy `!x.isValid` checks.
     */
    function collectIsValidTargetsNegative(
      expression: TSESTree.Expression
    ): TSESTree.LeftHandSideExpression[] {
      const node = stripExpressionWrappers(expression);
      if (
        node.type === AST_NODE_TYPES.UnaryExpression &&
        node.operator === '!'
      ) {
        const arg = stripExpressionWrappers(node.argument);
        if (
          arg.type === AST_NODE_TYPES.MemberExpression &&
          isIsValidMember(arg)
        ) {
          return [arg.object as TSESTree.LeftHandSideExpression];
        }
      }
      if (
        node.type === AST_NODE_TYPES.LogicalExpression &&
        node.operator === '||'
      ) {
        return [
          ...collectIsValidTargetsNegative(node.left),
          ...collectIsValidTargetsNegative(node.right),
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
      for (const key of canonicalizeKeys(keys)) {
        const count = scope.guards.get(key) ?? 0;
        scope.guards.set(key, count + 1);
      }
    }

    /**
     * @param keys The expression guard keys to remove.
     */
    function removeGuardsFromCurrentScope(keys: string[]): void {
      const scope = scopeStack[scopeStack.length - 1];
      if (!scope) return;
      for (const key of canonicalizeKeys(keys)) {
        const count = scope.guards.get(key) ?? 0;
        if (count <= 1) scope.guards.delete(key);
        else scope.guards.set(key, count - 1);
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
        addGuardsToCurrentScope(collectAllPositiveKeys(parent.test));
        return;
      }

      if (parent.alternate === node) {
        const saved = savedGuardsBeforeIf.get(parent);
        if (saved) {
          addGuardsToCurrentScope(saved);
          savedGuardsBeforeIf.delete(parent);
        }
        addGuardsToCurrentScope(collectAllNegativeKeys(parent.test));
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
     * Clears live chunk guards after an await/yield. Awaits in always-exiting
     * if branches only clear that branch's scopes.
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
     * Whether `key` is guarded in the current scope stack without crossing a
     * deferred (non-sync) function boundary. Sync callbacks are transparent.
     *
     * @param key The chunk guard key to look up.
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

export default requireChunkLoadedCheck;
