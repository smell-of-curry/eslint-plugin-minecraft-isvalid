import rule from '../src/rules/no-unnecessary-is-valid-check';
import { createRuleTester } from './rule-tester';

const ruleTester = createRuleTester();

ruleTester.run('no-unnecessary-is-valid-check', rule, {
  valid: [
    {
      name: 'isValid check on a plain (non-branded) reference is required',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          if (player.isValid) {
            player.kill();
          }
        }
      `,
    },
    {
      name: 'branded reference re-checked after an await is legitimate',
      code: `
        import { world, system } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          await system.waitTicks(1);
          if (player.isValid) {
            player.kill();
          }
        }
      `,
    },
    {
      name: 'outer branded reference re-checked inside a deferred callback',
      code: `
        import { world, system } from '@minecraft/server';
        const player = world.getAllPlayers()[0];
        system.run(() => {
          if (player.isValid) {
            player.kill();
          }
        });
      `,
    },
  ],
  invalid: [
    {
      name: 'isValid on a branded reference in the same sync scope',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          if (player.isValid) {
            player.kill();
          }
        }
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
    {
      name: 'isValid on a branded reference narrowed from getEntity',
      code: `
        import { world } from '@minecraft/server';
        function f(id: string) {
          const entity = world.getEntity(id);
          if (entity && entity.isValid) {
            entity.kill();
          }
        }
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
    {
      name: 'isValid on a branded sync-callback parameter',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          world.getAllPlayers().forEach(player => {
            if (player.isValid) {
              player.kill();
            }
          });
        }
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
  ],
});
