import {
  AST_NODE_TYPES,
  ESLintUtils,
  type TSESTree,
} from '@typescript-eslint/utils';
import type * as ts from 'typescript';

import {
  createRule,
  getRootIdentifier,
  getTypeOfNode as getTypeOfNodeShared,
  isForOfVariableInLoopWithAwait as isForOfVariableInLoopWithAwaitShared,
  isFromOuterFunctionScope as isFromOuterFunctionScopeShared,
  isIsValidMember,
  isOnlyThroughSyncCallbacks as isOnlyThroughSyncCallbacksShared,
  VALID_REFERENCE_BRAND,
} from '../utils';

type RuleOptions = [];
type MessageIds = 'unnecessaryIsValidCheck';

export const noUnnecessaryIsValidCheck = createRule<RuleOptions, MessageIds>({
  name: 'no-unnecessary-is-valid-check',
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Warn when checking isValid on references already known to be valid.',
    },
    schema: [],
    messages: {
      unnecessaryIsValidCheck:
        '{{name}} is already known to be valid here; remove this isValid check.',
    },
  },
  defaultOptions: [],
  create(context) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();
    const sourceCode = context.sourceCode;

    let invalidationSeen = false;
    const invalidationStack: boolean[] = [];
    const invalidationBeforeExitingBranch = new WeakMap<
      TSESTree.Statement,
      boolean
    >();

    function enterFunction() {
      invalidationStack.push(invalidationSeen);
      invalidationSeen = false;
    }
    function exitFunction() {
      invalidationSeen = invalidationStack.pop() ?? false;
    }

    return {
      ArrowFunctionExpression: enterFunction,
      'ArrowFunctionExpression:exit': exitFunction,
      FunctionExpression: enterFunction,
      'FunctionExpression:exit': exitFunction,
      FunctionDeclaration: enterFunction,
      'FunctionDeclaration:exit': exitFunction,

      AwaitExpression(node) {
        markInvalidation(node);
      },
      YieldExpression(node) {
        markInvalidation(node);
      },
      ForOfStatement(node: TSESTree.ForOfStatement) {
        if (node.await) markInvalidation(node);
      },
      'BlockStatement:exit'(node) {
        restoreInvalidationAfterExitingBranch(node);
      },
      'ReturnStatement:exit'(node) {
        restoreInvalidationAfterExitingBranch(node);
      },
      'ThrowStatement:exit'(node) {
        restoreInvalidationAfterExitingBranch(node);
      },

      MemberExpression(node) {
        if (!isIsValidMember(node)) return;
        reportIfPrevalidated(
          node.object as TSESTree.LeftHandSideExpression,
          node
        );
      },
      ChainExpression(node) {
        if (node.expression.type !== AST_NODE_TYPES.MemberExpression) return;
        if (!isIsValidMember(node.expression)) return;

        reportIfPrevalidated(
          node.expression.object as TSESTree.LeftHandSideExpression,
          node.expression
        );
      },
    };

    function markInvalidation(node: TSESTree.Node): void {
      const exitingBranch = findAlwaysExitingIfBranch(node);
      if (
        exitingBranch &&
        !invalidationBeforeExitingBranch.has(exitingBranch)
      ) {
        invalidationBeforeExitingBranch.set(exitingBranch, invalidationSeen);
      }
      invalidationSeen = true;
    }

    function restoreInvalidationAfterExitingBranch(
      node: TSESTree.Statement
    ): void {
      const previous = invalidationBeforeExitingBranch.get(node);
      if (previous === undefined) return;
      invalidationSeen = previous;
      invalidationBeforeExitingBranch.delete(node);
    }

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
      if (statement.type !== AST_NODE_TYPES.BlockStatement) return false;
      return branchGuaranteesFunctionExit(
        statement.body[statement.body.length - 1]
      );
    }

    function reportIfPrevalidated(
      expression: TSESTree.LeftHandSideExpression,
      reportNode: TSESTree.Node
    ) {
      const type = getTypeOfNode(expression);
      if (!type) return;
      if (!isPrevalidatedType(type)) return;
      if (invalidationSeen) return;

      const rootId = getRootIdentifier(expression);
      if (rootId) {
        const outerRef = getEffectiveOuterIdentifier(rootId);
        if (outerRef && !isOnlyThroughSyncCallbacksShared(outerRef, sourceCode))
          return;
        if (isForOfVariableInLoopWithAwaitShared(rootId, sourceCode)) return;
      }

      context.report({
        node: reportNode,
        messageId: 'unnecessaryIsValidCheck',
        data: {
          name: sourceCode.getText(expression),
        },
      });
    }

    function getEffectiveOuterIdentifier(
      identifier: TSESTree.Identifier
    ): TSESTree.Identifier | null {
      if (isFromOuterFunctionScopeShared(identifier, sourceCode))
        return identifier;
      return getForOfIterableOuterIdentifier(identifier);
    }

    function getForOfIterableOuterIdentifier(
      identifier: TSESTree.Identifier
    ): TSESTree.Identifier | null {
      const scope = sourceCode.getScope(identifier);
      let search: typeof scope | null = scope;

      while (search) {
        const found = search.set.get(identifier.name);
        if (found && found.defs.length === 1) {
          const defNode = found.defs[0].node;
          const varDecl = defNode.parent;
          if (!varDecl || varDecl.type !== AST_NODE_TYPES.VariableDeclaration)
            return null;

          const maybeForOf = varDecl.parent;
          if (!maybeForOf || maybeForOf.type !== AST_NODE_TYPES.ForOfStatement)
            return null;

          const iterableRoot = getRootIdentifier(
            maybeForOf.right as TSESTree.LeftHandSideExpression
          );
          if (!iterableRoot) return null;
          return getEffectiveOuterIdentifier(iterableRoot);
        }
        search = search.upper;
      }

      return null;
    }

    function isPrevalidatedType(type: ts.Type): boolean {
      if (
        type
          .getProperties()
          .some(symbol => symbol.getName() === VALID_REFERENCE_BRAND)
      ) {
        return true;
      }

      if (!('types' in type) || !Array.isArray(type.types)) return false;
      return (type.types as ts.Type[]).some(subType =>
        isPrevalidatedType(subType)
      );
    }

    function getTypeOfNode(
      node: TSESTree.LeftHandSideExpression
    ): ts.Type | null {
      return getTypeOfNodeShared(node, services, checker);
    }
  },
});

export default noUnnecessaryIsValidCheck;
