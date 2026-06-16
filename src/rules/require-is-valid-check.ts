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
  getRootIdentifier,
  getTypeOfNode as getTypeOfNodeShared,
  isForOfVariableInLoopWithAwait as isForOfVariableInLoopWithAwaitShared,
  isFromOuterFunctionScope as isFromOuterFunctionScopeShared,
  isIsValidMember,
  isOnlyThroughSafeCallbacks as isOnlyThroughSafeCallbacksShared,
  isPrevalidatedCallbackNode as isPrevalidatedCallbackNodeShared,
  PREVALIDATED_SCOPE_GUARD,
  stripExpressionWrappers,
  stripLeftHandSideWrappers,
  subtreeContainsAwait,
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
    const pendingGuardsAfterIf = new WeakMap<TSESTree.IfStatement, string[]>();
    const savedGuardsBeforeIf = new WeakMap<TSESTree.IfStatement, string[]>();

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
          if (keys.length > 0) {
            pendingGuardsAfterIf.set(node, keys);
          }
        }

        const positiveTargets = collectPositiveGuardTargets(node.test);
        if (
          positiveTargets.length > 0 &&
          branchGuaranteesEarlyExit(node.alternate)
        ) {
          const keys = resolveGuardKeys(positiveTargets);
          if (keys.length > 0) {
            pendingGuardsAfterIf.set(node, [
              ...(pendingGuardsAfterIf.get(node) ?? []),
              ...keys,
            ]);
          }
        }
      },
      'IfStatement:exit'(node) {
        const pendingKeys = pendingGuardsAfterIf.get(node);
        if (!pendingKeys?.length) return;
        if (subtreeContainsAwait(node)) {
          pendingGuardsAfterIf.delete(node);
          return;
        }
        addGuardsToCurrentScope(pendingKeys);
      },
      CallExpression(node) {
        const guardedArgIdx = getValidTypeGuardArgIndex(node);
        for (let i = 0; i < node.arguments.length; i++) {
          if (i === guardedArgIdx) continue;
          const argument = node.arguments[i];
          if (argument.type === AST_NODE_TYPES.SpreadElement) {
            inspectReferenceUsage(argument.argument);
            continue;
          }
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
      'AwaitExpression:exit'() {
        invalidateAllGuards();
      },
      'YieldExpression:exit'() {
        invalidateAllGuards();
      },
      AssignmentExpression(node) {
        const key = getExpressionKey(
          node.left as TSESTree.LeftHandSideExpression
        );
        if (!key) return;

        clearGuardForKey(key);

        const typeName = getTrackedTypeName(
          node.left as TSESTree.LeftHandSideExpression
        );
        if (typeName) {
          addGuardsToCurrentScope([key]);
        }
      },
      VariableDeclarator(node) {
        if (!node.init) return;

        if (node.id.type === AST_NODE_TYPES.Identifier) {
          const typeName = getTrackedTypeName(
            node.id as TSESTree.LeftHandSideExpression
          );
          if (typeName) {
            addGuardsToCurrentScope([node.id.name]);
          }
          return;
        }

        if (
          node.id.type === AST_NODE_TYPES.ObjectPattern ||
          node.id.type === AST_NODE_TYPES.ArrayPattern
        ) {
          guardTrackedBindingPattern(node.id);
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
        if (node.await) invalidateAllGuards();
        if (!node.await && !subtreeContainsAwait(node.body))
          guardLoopVariable(node.left);
      },
      ForInStatement(node) {
        guardLoopVariable(node.left);
      },
    };

    function pushScope(node: TSESTree.Node, isFunctionBoundary: boolean) {
      scopeStack.push({ node, guards: new Map(), isFunctionBoundary });
    }

    function popScope(node: TSESTree.Node) {
      const scope = scopeStack[scopeStack.length - 1];
      if (scope?.node === node) {
        scopeStack.pop();
      }
    }

    function addBranchGuards(node: TSESTree.BlockStatement) {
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
        guardPrevalidatedBindingPattern(pattern);
      }
    }

    function guardPrevalidatedBindingPattern(pattern: TSESTree.Node): void {
      guardBindingPattern(pattern, node => isPrevalidatedReference(node));
    }

    function guardTrackedBindingPattern(pattern: TSESTree.Node): void {
      guardBindingPattern(pattern, node => !!getTrackedTypeName(node));
    }

    function guardBindingPattern(
      pattern: TSESTree.Node,
      shouldGuard: (node: TSESTree.LeftHandSideExpression) => boolean
    ): void {
      if (pattern.type === AST_NODE_TYPES.Identifier) {
        if (!shouldGuard(pattern as TSESTree.LeftHandSideExpression)) return;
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

    function isPrevalidatedReference(
      node: TSESTree.LeftHandSideExpression
    ): boolean {
      const type = getTypeOfNode(node);
      if (!type) return false;
      return isPrevalidatedType(type);
    }

    function hasPrevalidatedMembers(node: TSESTree.Identifier): boolean {
      const type = getTypeOfNode(node as TSESTree.LeftHandSideExpression);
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

          const typeName = getTrackedTypeName(
            declaration.id as TSESTree.LeftHandSideExpression
          );
          if (typeName) {
            addGuardsToCurrentScope([declaration.id.name]);
          }
        }
        return;
      }

      if (left.type !== AST_NODE_TYPES.Identifier) return;

      const typeName = getTrackedTypeName(
        left as TSESTree.LeftHandSideExpression
      );
      if (typeName) {
        addGuardsToCurrentScope([left.name]);
      }
    }

    function addGuardsToCurrentScope(keys: string[]) {
      const scope = scopeStack[scopeStack.length - 1];
      if (!scope) return;

      for (const key of keys) {
        const count = scope.guards.get(key) ?? 0;
        scope.guards.set(key, count + 1);
      }
    }

    function isExpressionGuarded(key: string): boolean {
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const count = scopeStack[index].guards.get(key);
        if (count && count > 0) return true;
      }
      return false;
    }

    function clearGuardForKey(key: string) {
      for (const scope of scopeStack) {
        scope.guards.delete(key);
      }
    }

    function invalidateAllGuards() {
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        scopeStack[index].guards.clear();
        if (scopeStack[index].isFunctionBoundary) break;
      }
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

      if (isPrevalidatedReference(expression)) {
        const rootId = getRootIdentifier(expression);
        if (!rootId) return;

        const fromOuter = isFromOuterFunctionScope(rootId);
        const forOfAwait = isForOfVariableInLoopWithAwait(rootId);
        if (!fromOuter && !forOfAwait) return;
        if (fromOuter && isOnlyThroughSafeCallbacks(rootId)) {
          if (isGuardedInCurrentFunctionScope(PREVALIDATED_SCOPE_GUARD)) return;
          const outerKey = getExpressionKey(expression);
          if (outerKey && isExpressionGuarded(outerKey)) return;
          if (isBaseObjectGuarded(expression)) return;
        }

        const key = getExpressionKey(expression);
        if (key && isGuardedInCurrentFunctionScope(key)) return;
        if (isBaseObjectGuardedInCurrentFunctionScope(expression)) return;

        context.report({
          node: reportNode,
          messageId: 'missingIsValidCheck',
          data: {
            name: sourceCode.getText(expression),
            typeName,
          },
        });
        return;
      }

      const key = getExpressionKey(expression);
      if (!key) return;

      if (isExpressionGuarded(key)) return;
      if (isBaseObjectGuarded(expression)) return;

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

    function isBaseObjectGuarded(
      expression: TSESTree.LeftHandSideExpression
    ): boolean {
      const node = stripLeftHandSideWrappers(expression);
      if (node.type !== AST_NODE_TYPES.MemberExpression) return false;

      const baseObject = node.object as TSESTree.LeftHandSideExpression;
      const baseKey = getExpressionKey(baseObject);
      if (!baseKey) return false;
      if (isExpressionGuarded(baseKey)) return true;

      return isBaseObjectGuarded(baseObject);
    }

    function isGuardedInCurrentFunctionScope(key: string): boolean {
      for (let index = scopeStack.length - 1; index >= 0; index--) {
        const count = scopeStack[index].guards.get(key);
        if (count && count > 0) return true;
        if (scopeStack[index].isFunctionBoundary) break;
      }
      return false;
    }

    function isBaseObjectGuardedInCurrentFunctionScope(
      expression: TSESTree.LeftHandSideExpression
    ): boolean {
      const node = stripLeftHandSideWrappers(expression);
      if (node.type !== AST_NODE_TYPES.MemberExpression) return false;

      const baseObject = node.object as TSESTree.LeftHandSideExpression;
      const baseKey = getExpressionKey(baseObject);
      if (!baseKey) return false;
      if (isGuardedInCurrentFunctionScope(baseKey)) return true;

      return isBaseObjectGuardedInCurrentFunctionScope(baseObject);
    }

    function isForOfVariableInLoopWithAwait(
      identifier: TSESTree.Identifier
    ): boolean {
      return isForOfVariableInLoopWithAwaitShared(identifier, sourceCode);
    }

    function isFromOuterFunctionScope(
      identifier: TSESTree.Identifier
    ): boolean {
      return isFromOuterFunctionScopeShared(identifier, sourceCode);
    }

    function isOnlyThroughSafeCallbacks(
      identifier: TSESTree.Identifier
    ): boolean {
      return isOnlyThroughSafeCallbacksShared(
        identifier,
        sourceCode,
        services,
        checker
      );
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
