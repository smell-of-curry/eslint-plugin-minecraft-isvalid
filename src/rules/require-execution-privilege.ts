import {
  AST_NODE_TYPES,
  ESLintUtils,
  type TSESTree,
} from '@typescript-eslint/utils';

import {
  createRule,
  DEFAULT_TRACKED_MODULES,
  findFirstAwait,
  formatApiName,
  getCalleeSymbol,
  getExecutionPrivilegeAt,
  getPropertySymbol,
  getSymbolDocumentationText,
  isClassMemberProperty,
  isEarlyCallable,
  isEarlyReadable,
  isForbiddenCallInRestricted,
  isForbiddenEditInRestricted,
  isFunctionNode,
  isSyncCallbackNode,
  programImportsTrackedModule,
  resolveSameFileFunction,
  symbolBelongsToTrackedModule,
} from '../utils';

type RuleOptions = [
  {
    trackedModules?: string[];
    checkEarlyPropertyReads?: boolean;
  },
];

type MessageIds =
  | 'restrictedExecution'
  | 'restrictedPropertyWrite'
  | 'earlyExecution'
  | 'earlyPropertyRead'
  | 'restrictedExecutionTransitive'
  | 'earlyExecutionTransitive';

/** Cycle-safe cap on same-file helper propagation depth. */
const MAX_HELPER_DEPTH = 10;

export const requireExecutionPrivilege = createRule<RuleOptions, MessageIds>({
  name: 'require-execution-privilege',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow @minecraft/server APIs that are illegal in restricted-execution or early-execution contexts.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          trackedModules: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Modules whose APIs are privilege-checked (default: @minecraft/server).',
          },
          checkEarlyPropertyReads: {
            type: 'boolean',
            description:
              'When true (default), property reads in early-execution that lack an early-readable marker are flagged.',
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      restrictedExecution:
        "'{{api}}' can't be called in restricted-execution mode (before-event/custom-command callbacks). Defer it with system.run(), or move it after an await.",
      restrictedPropertyWrite:
        "'{{api}}' can't be edited in restricted-execution mode (before-event/custom-command callbacks). Defer the write with system.run(), or move it after an await.",
      earlyExecution:
        "'{{api}}' is not available in early-execution mode (module top level / startup). Move it into world.afterEvents.worldLoad or a system.run() callback.",
      earlyPropertyRead:
        "'{{api}}' can't be read in early-execution mode (module top level / startup). Move the read into world.afterEvents.worldLoad or a system.run() callback.",
      restrictedExecutionTransitive:
        "'{{helper}}' calls '{{api}}', which can't be used in restricted-execution mode (before-event/custom-command callbacks). Defer '{{helper}}' with system.run(), or move it after an await.",
      earlyExecutionTransitive:
        "'{{helper}}' calls '{{api}}', which is not available in early-execution mode (module top level / startup). Move '{{helper}}' into world.afterEvents.worldLoad or a system.run() callback.",
    },
  },
  defaultOptions: [
    {
      trackedModules: [...DEFAULT_TRACKED_MODULES],
      checkEarlyPropertyReads: true,
    },
  ],
  create(context, [rawOptions = {} as RuleOptions[0]]) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();
    const sourceCode = context.sourceCode;

    const trackedModules = rawOptions.trackedModules?.length
      ? rawOptions.trackedModules
      : [...DEFAULT_TRACKED_MODULES];
    const checkEarlyPropertyReads =
      rawOptions.checkEarlyPropertyReads !== false;

    let fileImportsTracked = false;

    /**
     * @param node The node whose privilege should be resolved.
     * @returns the privilege in effect at the node.
     */
    function privilegeAt(node: TSESTree.Node) {
      return getExecutionPrivilegeAt(
        node,
        services,
        checker,
        fileImportsTracked
      );
    }

    /**
     * Reports a forbidden call under the current privilege.
     *
     * @param node The call expression.
     * @param api Display name for the diagnostic.
     * @param docText Callee documentation text.
     * @param privilege Privilege at the call site.
     */
    function checkCall(
      node: TSESTree.CallExpression,
      api: string,
      docText: string,
      privilege: ReturnType<typeof privilegeAt>
    ): void {
      if (privilege === 'restricted') {
        if (!isForbiddenCallInRestricted(docText)) return;
        context.report({
          node,
          messageId: 'restrictedExecution',
          data: { api },
        });
        return;
      }

      if (privilege === 'early') {
        if (isEarlyCallable(docText)) return;
        context.report({ node, messageId: 'earlyExecution', data: { api } });
      }
    }

    /**
     * Reports a forbidden property write under restricted privilege.
     *
     * @param node The member expression being written.
     * @param api Display name for the diagnostic.
     * @param docText Property documentation text.
     * @param privilege Privilege at the write site.
     */
    function checkPropertyWrite(
      node: TSESTree.MemberExpression,
      api: string,
      docText: string,
      privilege: ReturnType<typeof privilegeAt>
    ): void {
      if (privilege === 'restricted') {
        if (!isForbiddenEditInRestricted(docText)) return;
        context.report({
          node,
          messageId: 'restrictedPropertyWrite',
          data: { api },
        });
        return;
      }

      if (privilege === 'early') {
        // No "writable in early" marker exists in the API; treat unreadable
        // tracked properties as unwritable too.
        if (isEarlyReadable(docText)) return;
        context.report({ node, messageId: 'earlyExecution', data: { api } });
      }
    }

    /**
     * Reports a forbidden property read under early privilege.
     *
     * @param node The member expression being read.
     * @param api Display name for the diagnostic.
     * @param docText Property documentation text.
     * @param privilege Privilege at the read site.
     */
    function checkPropertyRead(
      node: TSESTree.MemberExpression,
      api: string,
      docText: string,
      privilege: ReturnType<typeof privilegeAt>
    ): void {
      if (!checkEarlyPropertyReads) return;
      if (privilege !== 'early') return;
      if (isEarlyReadable(docText)) return;
      context.report({ node, messageId: 'earlyPropertyRead', data: { api } });
    }

    /**
     * Scans a same-file helper's body for a tracked-module call that violates
     * the caller's privilege, propagating transitively through further
     * same-file synchronous calls. Deferred callbacks (`system.run*`, promise
     * continuations, event subscriptions) inside the helper are skipped, and
     * restricted propagation stops at the helper's first `await`/`yield`
     * (coroutine resumptions run at default privilege).
     *
     * @param fn The helper function node to scan.
     * @param privilege The caller's privilege ('restricted' or 'early').
     * @param visited Helper functions already scanned (cycle guard).
     * @param depth Current propagation depth.
     * @returns the offending API's display text, or null when clean.
     */
    function findTransitiveCallViolation(
      fn: TSESTree.Node,
      privilege: 'restricted' | 'early',
      visited: Set<TSESTree.Node>,
      depth: number
    ): string | null {
      if (depth > MAX_HELPER_DEPTH) return null;
      if (!isFunctionNode(fn)) return null;

      // ponytail: position-based await cutoff (same approximation as the
      // direct restricted check); upgrade path is per-path CFG analysis.
      const firstAwait =
        privilege === 'restricted' ? findFirstAwait(fn.body) : null;
      const syncEnd = firstAwait ? firstAwait.range[1] : Infinity;

      /**
       * @param node The subtree to scan within the helper body.
       * @returns the offending API text, or null.
       */
      function scan(node: TSESTree.Node): string | null {
        if (node.range[0] >= syncEnd) return null;
        // Nested functions defer execution unless they are sync array callbacks.
        if (node !== fn && isFunctionNode(node) && !isSyncCallbackNode(node))
          return null;

        if (node.type === AST_NODE_TYPES.CallExpression) {
          const symbol = getCalleeSymbol(node, services, checker);
          if (symbol && symbolBelongsToTrackedModule(symbol, trackedModules)) {
            const docText = getSymbolDocumentationText(symbol, checker);
            if (
              privilege === 'restricted' &&
              isForbiddenCallInRestricted(docText)
            )
              return formatApiName(node, sourceCode);
            if (privilege === 'early' && !isEarlyCallable(docText))
              return formatApiName(node, sourceCode);
          } else {
            const helper = resolveSameFileFunction(node.callee, sourceCode);
            if (helper && !visited.has(helper)) {
              visited.add(helper);
              const found = findTransitiveCallViolation(
                helper,
                privilege,
                visited,
                depth + 1
              );
              if (found) return found;
            }
          }
        }

        for (const key of Object.keys(node) as (keyof typeof node)[]) {
          if (key === 'parent') continue;
          const value = node[key];
          if (!value || typeof value !== 'object') continue;
          if (Array.isArray(value)) {
            for (const item of value) {
              if (item && typeof item === 'object' && 'type' in item) {
                const found = scan(item as unknown as TSESTree.Node);
                if (found) return found;
              }
            }
          } else if ('type' in value) {
            const found = scan(value as unknown as TSESTree.Node);
            if (found) return found;
          }
        }
        return null;
      }

      return scan(fn.body);
    }

    /**
     * @param node A member expression that may be the object of a call.
     * @returns true if this member is only the callee object of a CallExpression.
     */
    function isCallCalleeObject(node: TSESTree.MemberExpression): boolean {
      const parent = node.parent;
      return (
        !!parent &&
        parent.type === AST_NODE_TYPES.CallExpression &&
        parent.callee === node
      );
    }

    /**
     * @param node A member expression.
     * @returns true if this member is the left-hand side of an assignment/update/delete.
     */
    function isWriteTarget(node: TSESTree.MemberExpression): boolean {
      const parent = node.parent;
      if (!parent) return false;
      if (
        parent.type === AST_NODE_TYPES.AssignmentExpression &&
        parent.left === node
      )
        return true;
      if (
        parent.type === AST_NODE_TYPES.UpdateExpression &&
        parent.argument === node
      )
        return true;
      if (
        parent.type === AST_NODE_TYPES.UnaryExpression &&
        parent.operator === 'delete' &&
        parent.argument === node
      )
        return true;
      return false;
    }

    return {
      Program(node) {
        fileImportsTracked = programImportsTrackedModule(node, trackedModules);
      },

      CallExpression(node) {
        const privilege = privilegeAt(node);
        if (privilege === 'default') return;

        const symbol = getCalleeSymbol(node, services, checker);
        if (symbol && symbolBelongsToTrackedModule(symbol, trackedModules)) {
          const docText = getSymbolDocumentationText(symbol, checker);
          const api = formatApiName(node, sourceCode);
          checkCall(node, api, docText, privilege);
          return;
        }

        // Same-file synchronous helper: propagate the caller's privilege into
        // its body and report at this call site (the actionable location).
        if (node.callee.type !== AST_NODE_TYPES.Identifier) return;
        const helperFn = resolveSameFileFunction(node.callee, sourceCode);
        if (!helperFn) return;

        const api = findTransitiveCallViolation(
          helperFn,
          privilege,
          new Set([helperFn]),
          0
        );
        if (!api) return;

        context.report({
          node,
          messageId:
            privilege === 'restricted'
              ? 'restrictedExecutionTransitive'
              : 'earlyExecutionTransitive',
          data: { helper: node.callee.name, api },
        });
      },

      MemberExpression(node) {
        // Call sites are handled by CallExpression (avoids double-reporting the
        // property read of `foo.bar()` as an early property read).
        if (isCallCalleeObject(node)) return;

        const privilege = privilegeAt(node);
        if (privilege === 'default') return;

        const symbol = getPropertySymbol(node, services, checker);
        if (!symbol) return;
        if (!symbolBelongsToTrackedModule(symbol, trackedModules)) return;

        // Only class members are native getters/setters that enforce
        // privileges; enum members, interface properties (Vector3.x), and
        // module-level consts are plain JS values and never throw. The
        // restricted checks stay marker-driven (markers only appear on class
        // members), but early has no per-property forbidden marker, so gate it.
        if (privilege === 'early' && !isClassMemberProperty(symbol)) return;

        const docText = getSymbolDocumentationText(symbol, checker);
        const api = formatApiName(node, sourceCode);

        if (isWriteTarget(node)) {
          checkPropertyWrite(node, api, docText, privilege);
          return;
        }

        checkPropertyRead(node, api, docText, privilege);
      },
    };
  },
});

export default requireExecutionPrivilege;
