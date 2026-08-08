import { AST_NODE_TYPES, type TSESTree } from '@typescript-eslint/utils';

import {
  getExpressionKey,
  isIsChunkLoadedMember,
  stripExpressionWrappers,
  subtreeContainsAwait,
} from './ast';
import { CHUNK_GUARD_KEY_SEPARATOR } from './constants';

/**
 * Composes a chunk-loaded guard key from dimension and location expression keys.
 *
 * @param dimensionKey Key for the Dimension receiver expression.
 * @param locationKey Key for the Vector3 location argument expression.
 * @returns the composite guard key.
 */
export function makeChunkGuardKey(
  dimensionKey: string,
  locationKey: string
): string {
  return `${dimensionKey}${CHUNK_GUARD_KEY_SEPARATOR}${locationKey}`;
}

/**
 * Parses a `dimension.isChunkLoaded(location)` call into expression keys.
 *
 * @param expression Candidate call (or wrapper around one).
 * @param getText Source-text lookup for computed property keys.
 * @returns dimension/location keys, or null when the shape does not match.
 */
export function getIsChunkLoadedCallKeys(
  expression: TSESTree.Expression,
  getText: (node: TSESTree.Node) => string
): { dimensionKey: string; locationKey: string; key: string } | null {
  const node = stripExpressionWrappers(expression);
  if (node.type !== AST_NODE_TYPES.CallExpression) return null;
  if (node.arguments.length < 1) return null;

  const callee = stripExpressionWrappers(node.callee as TSESTree.Expression);
  if (callee.type !== AST_NODE_TYPES.MemberExpression) return null;
  if (!isIsChunkLoadedMember(callee)) return null;

  const locationArg = node.arguments[0];
  if (locationArg.type === AST_NODE_TYPES.SpreadElement) return null;

  const dimensionKey = getExpressionKey(
    callee.object as TSESTree.LeftHandSideExpression,
    getText
  );
  const locationKey = getLocationProofKey(locationArg, getText);
  if (!dimensionKey || !locationKey) return null;

  return {
    dimensionKey,
    locationKey,
    key: makeChunkGuardKey(dimensionKey, locationKey),
  };
}

/**
 * Resolves a location expression to a proof key.
 *
 * Note: `Vector3Utils.add(base, offset)` is intentionally NOT treated as the
 * same proof as `base` — X/Z offsets can cross into an unloaded neighboring
 * chunk. Callers must bind the final location and check that.
 *
 * @param expression Location argument expression.
 * @param getText Source-text lookup for computed property keys.
 * @returns the location proof key, or null.
 */
export function getLocationProofKey(
  expression: TSESTree.Expression,
  getText: (node: TSESTree.Node) => string
): string | null {
  return getExpressionKey(
    stripExpressionWrappers(expression) as TSESTree.LeftHandSideExpression,
    getText
  );
}

/**
 * Parses `isLoadedBlock(block)` into a chunk-guard key for
 * `block.dimension` + `block.location`.
 *
 * @param expression Candidate call.
 * @param getText Source-text lookup for computed property keys.
 * @returns the composite guard key, or null.
 */
export function getIsLoadedBlockGuardKey(
  expression: TSESTree.Expression,
  getText: (node: TSESTree.Node) => string
): string | null {
  const node = stripExpressionWrappers(expression);
  if (node.type !== AST_NODE_TYPES.CallExpression) return null;
  if (node.arguments.length < 1) return null;

  const callee = stripExpressionWrappers(node.callee as TSESTree.Expression);
  if (callee.type !== AST_NODE_TYPES.Identifier) return null;
  if (callee.name !== 'isLoadedBlock') return null;

  const blockArg = node.arguments[0];
  if (blockArg.type === AST_NODE_TYPES.SpreadElement) return null;
  const blockKey = getExpressionKey(
    blockArg as TSESTree.LeftHandSideExpression,
    getText
  );
  if (!blockKey) return null;
  return makeChunkGuardKey(`${blockKey}.dimension`, `${blockKey}.location`);
}

/**
 * Builds the chunk-guard key implied by a valid `Block` handle
 * (`block.dimension` + `block.location`).
 *
 * @param blockKey Expression key for the Block reference.
 * @returns the composite guard key.
 */
export function makeBlockHandleChunkGuardKey(blockKey: string): string {
  return makeChunkGuardKey(`${blockKey}.dimension`, `${blockKey}.location`);
}

/**
 * Collects chunk-guard keys established on the truthy path of a condition
 * (`dim.isChunkLoaded(loc)`, `=== true`, `&&` chains, …).
 *
 * @param expression The condition expression.
 * @param getText Source-text lookup for computed property keys.
 * @returns guard keys proven when the expression is truthy.
 */
export function collectPositiveChunkGuardKeys(
  expression: TSESTree.Expression,
  getText: (node: TSESTree.Node) => string
): string[] {
  const node = stripExpressionWrappers(expression);

  const direct = getIsChunkLoadedCallKeys(node, getText);
  if (direct) return [direct.key];

  const loadedBlock = getIsLoadedBlockGuardKey(node, getText);
  if (loadedBlock) return [loadedBlock];

  if (
    node.type === AST_NODE_TYPES.LogicalExpression &&
    node.operator === '&&'
  ) {
    return [
      ...collectPositiveChunkGuardKeys(node.left, getText),
      ...collectPositiveChunkGuardKeys(node.right, getText),
    ];
  }

  if (node.type === AST_NODE_TYPES.BinaryExpression) {
    const left = expressionSide(node.left);
    const right = expressionSide(node.right);
    if (!left || !right) return [];

    if (isStrictEqualityOperator(node.operator)) {
      if (isTruthyLiteral(right)) {
        const keys = getIsChunkLoadedCallKeys(left, getText);
        if (keys) return [keys.key];
      }
      if (isTruthyLiteral(left)) {
        const keys = getIsChunkLoadedCallKeys(right, getText);
        if (keys) return [keys.key];
      }
    }
    if (isInequalityOperator(node.operator)) {
      if (isFalsyLiteral(right)) {
        const keys = getIsChunkLoadedCallKeys(left, getText);
        if (keys) return [keys.key];
      }
      if (isFalsyLiteral(left)) {
        const keys = getIsChunkLoadedCallKeys(right, getText);
        if (keys) return [keys.key];
      }
    }
  }

  return [];
}

/**
 * Collects chunk-guard keys established on the falsy path of a condition
 * (`!dim.isChunkLoaded(loc)`, `=== false`, `||` chains, …).
 *
 * @param expression The condition expression.
 * @param getText Source-text lookup for computed property keys.
 * @returns guard keys proven when the expression is falsy.
 */
export function collectNegativeChunkGuardKeys(
  expression: TSESTree.Expression,
  getText: (node: TSESTree.Node) => string
): string[] {
  const node = stripExpressionWrappers(expression);

  if (node.type === AST_NODE_TYPES.UnaryExpression && node.operator === '!') {
    const argument = expressionSide(node.argument);
    if (!argument) return [];
    const keys = getIsChunkLoadedCallKeys(argument, getText);
    if (keys) return [keys.key];
    const loadedBlock = getIsLoadedBlockGuardKey(argument, getText);
    if (loadedBlock) return [loadedBlock];
  }

  if (
    node.type === AST_NODE_TYPES.LogicalExpression &&
    node.operator === '||'
  ) {
    return [
      ...collectNegativeChunkGuardKeys(node.left, getText),
      ...collectNegativeChunkGuardKeys(node.right, getText),
    ];
  }

  if (node.type === AST_NODE_TYPES.BinaryExpression) {
    const left = expressionSide(node.left);
    const right = expressionSide(node.right);
    if (!left || !right) return [];

    if (isStrictEqualityOperator(node.operator)) {
      if (isFalsyLiteral(right)) {
        const keys = getIsChunkLoadedCallKeys(left, getText);
        if (keys) return [keys.key];
      }
      if (isFalsyLiteral(left)) {
        const keys = getIsChunkLoadedCallKeys(right, getText);
        if (keys) return [keys.key];
      }
    }
    if (isInequalityOperator(node.operator)) {
      if (isTruthyLiteral(right)) {
        const keys = getIsChunkLoadedCallKeys(left, getText);
        if (keys) return [keys.key];
      }
      if (isTruthyLiteral(left)) {
        const keys = getIsChunkLoadedCallKeys(right, getText);
        if (keys) return [keys.key];
      }
    }
  }

  return [];
}

/**
 * Collects positive chunk guards established after the last await/yield in an
 * `&&` chain (guards before that boundary cannot protect later operands).
 *
 * @param expression The condition or left operand to inspect.
 * @param getText Source-text lookup for computed property keys.
 * @returns guard keys still valid at the expression's end.
 */
export function collectPositiveChunkGuardKeysAfterLastInvalidation(
  expression: TSESTree.Expression,
  getText: (node: TSESTree.Node) => string
): string[] {
  const node = stripExpressionWrappers(expression);
  if (
    node.type !== AST_NODE_TYPES.LogicalExpression ||
    node.operator !== '&&'
  ) {
    return subtreeContainsAwait(node)
      ? []
      : collectPositiveChunkGuardKeys(node, getText);
  }

  if (subtreeContainsAwait(node.right)) {
    return collectPositiveChunkGuardKeysAfterLastInvalidation(
      node.right,
      getText
    );
  }

  const leftKeys = subtreeContainsAwait(node.left)
    ? collectPositiveChunkGuardKeysAfterLastInvalidation(node.left, getText)
    : collectPositiveChunkGuardKeys(node.left, getText);
  return [...leftKeys, ...collectPositiveChunkGuardKeys(node.right, getText)];
}

/**
 * Whether a statement always exits its enclosing block via return/throw/break/
 * continue (used for post-if early-exit guards).
 *
 * @param statement The branch statement to inspect.
 * @returns true when the branch always exits early.
 */
export function branchGuaranteesEarlyExit(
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
 * Whether a branch exits the current function (return/throw only).
 *
 * @param statement The branch statement to inspect.
 * @returns true when the branch always returns or throws.
 */
export function branchGuaranteesFunctionExit(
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

/**
 * Narrows a binary/unary operand to an expression (drops private identifiers).
 *
 * @param node Binary left/right or unary argument.
 * @returns the expression, or null when it is a private identifier.
 */
function expressionSide(
  node:
    | TSESTree.Expression
    | TSESTree.PrivateIdentifier
    | TSESTree.UnaryExpression['argument']
): TSESTree.Expression | null {
  if (node.type === AST_NODE_TYPES.PrivateIdentifier) return null;
  return node as TSESTree.Expression;
}

/**
 * @param operator Binary operator.
 * @returns true for `==` / `===`.
 */
function isStrictEqualityOperator(
  operator: TSESTree.BinaryExpression['operator']
): boolean {
  return operator === '===' || operator === '==';
}

/**
 * @param operator Binary operator.
 * @returns true for `!=` / `!==`.
 */
function isInequalityOperator(
  operator: TSESTree.BinaryExpression['operator']
): boolean {
  return operator === '!==' || operator === '!=';
}

/**
 * @param expression Candidate literal.
 * @returns true for boolean `true`.
 */
function isTruthyLiteral(expression: TSESTree.Expression): boolean {
  return (
    expression.type === AST_NODE_TYPES.Literal && expression.value === true
  );
}

/**
 * @param expression Candidate literal.
 * @returns true for boolean `false`.
 */
function isFalsyLiteral(expression: TSESTree.Expression): boolean {
  return (
    expression.type === AST_NODE_TYPES.Literal && expression.value === false
  );
}
