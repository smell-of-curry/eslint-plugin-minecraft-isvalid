import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { describe, it } from 'vitest';

describe('valid-types.d.ts compile fixture', () => {
  it('brands optioned/no-options event callbacks, chat, projectile, and custom registry', () => {
    const fixtureDir = path.join(__dirname, 'fixtures/valid-types-stub');

    execFileSync(
      process.execPath,
      [
        require.resolve('typescript/lib/tsc.js'),
        '-p',
        'tsconfig.json',
        '--noEmit',
      ],
      {
        cwd: fixtureDir,
        stdio: 'pipe',
      }
    );
  });
});
