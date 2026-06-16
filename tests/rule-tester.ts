import * as path from 'node:path';

import { RuleTester } from '@typescript-eslint/rule-tester';
import { afterAll, describe, it } from 'vitest';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

export const FIXTURES_DIR = path.join(__dirname, 'fixtures');

/**
 * Builds a {@link RuleTester} wired for type-aware testing against the stub
 * `@minecraft/server` declarations in `tests/fixtures`.
 *
 * @returns a configured rule tester instance.
 */
export function createRuleTester(): RuleTester {
  return new RuleTester({
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: FIXTURES_DIR,
      },
    },
  });
}
