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

    let awaitSeen = false;
    const awaitStack: boolean[] = [];

    function enterFunction() {
      awaitStack.push(awaitSeen);
      awaitSeen = false;
    }
    function exitFunction() {
      awaitSeen = awaitStack.pop() ?? false;
    }

    return {
      ArrowFunctionExpression: enterFunction,
      'ArrowFunctionExpression:exit': exitFunction,
      FunctionExpression: enterFunction,
      'FunctionExpression:exit': exitFunction,
      FunctionDeclaration: enterFunction,
      'FunctionDeclaration:exit': exitFunction,

      AwaitExpression() {
        awaitSeen = true;
      },
      ForOfStatement(node: TSESTree.ForOfStatement) {
        if (node.await) awaitSeen = true;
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

    function reportIfPrevalidated(
      expression: TSESTree.LeftHandSideExpression,
      reportNode: TSESTree.Node
    ) {
      const type = getTypeOfNode(expression);
      if (!type) return;
      if (!isPrevalidatedType(type)) return;
      if (awaitSeen) return;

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
