import { ESLintUtils } from '@typescript-eslint/utils';

/**
 * Shared rule creator that points each rule's docs at this repository.
 */
export const createRule = ESLintUtils.RuleCreator(
  ruleName =>
    `https://github.com/smell-of-curry/eslint-plugin-minecraft-isvalid/blob/main/docs/rules/${ruleName}.md`
);
