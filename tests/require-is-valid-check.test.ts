import rule from '../src/rules/require-is-valid-check';
import { createRuleTester } from './rule-tester';

const ruleTester = createRuleTester();

ruleTester.run('require-is-valid-check', rule, {
  valid: [
    {
      name: 'branded reference obtained and used in the same sync scope',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          player.kill();
        }
      `,
    },
    {
      name: 'plain reference guarded with an early-return isValid check',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          if (!player.isValid) return;
          player.kill();
        }
      `,
    },
    {
      name: 'only safe properties (id/typeId) are read on a plain reference',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          const id = player.id;
          const type = player.typeId;
          return id + type;
        }
      `,
    },
    {
      name: 'for-of loop without await uses the branded loop variable',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          for (const p of world.getAllPlayers()) {
            p.kill();
          }
        }
      `,
    },
    {
      name: 'pre-validated event callback parameter used directly',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityHurt.subscribe(event => {
          event.hurtEntity.kill();
        });
      `,
    },
    {
      name: 'reference narrowed through a Valid* type-guard predicate',
      code: `
        import { Entity, isValidEntity } from '@minecraft/server';
        function f(entity: Entity) {
          if (isValidEntity(entity)) {
            entity.kill();
          }
        }
      `,
    },
    {
      name: 'outer branded reference reached only through a sync callback',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          [1, 2, 3].forEach(() => {
            player.kill();
          });
        }
      `,
    },
    {
      name: 'branded reference guarded at declaration is trusted in a deferred callback',
      code: `
        import { world, system } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          system.run(() => {
            player.kill();
          });
        }
      `,
    },
    {
      name: 'pre-validated event payload is trusted inside a nested deferred callback',
      code: `
        import { world, system } from '@minecraft/server';
        world.afterEvents.entityHurt.subscribe(event => {
          system.run(() => {
            event.hurtEntity.kill();
          });
        });
      `,
    },
    {
      name: 'Entity id/typeId remain safe to read even after an await',
      code: `
        import { Player, system } from '@minecraft/server';
        async function f(player: Player) {
          if (!player.isValid) return;
          await system.waitTicks(1);
          return player.id + player.typeId;
        }
      `,
    },
  ],
  invalid: [
    {
      name: 'plain reference used without any isValid check',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'plain reference re-used after an await without re-checking',
      code: `
        import { Player, system } from '@minecraft/server';
        async function f(player: Player) {
          if (!player.isValid) return;
          await system.waitTicks(1);
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'plain outer reference used inside a deferred system.run callback',
      code: `
        import { Player, system } from '@minecraft/server';
        function f(player: Player) {
          system.run(() => {
            player.kill();
          });
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'branded loop variable used after await inside a for-of loop',
      code: `
        import { world, system } from '@minecraft/server';
        async function f() {
          for (const p of world.getAllPlayers()) {
            await system.waitTicks(1);
            p.kill();
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'component subclass is tracked via its Component base after await',
      code: `
        import { EntityInventoryComponent, system } from '@minecraft/server';
        async function f(component: EntityInventoryComponent) {
          if (!component.isValid) return;
          await system.waitTicks(1);
          return component.container;
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'typeId is not a safe property on Block (only on Entity) so it is reported after await',
      code: `
        import { Block, system } from '@minecraft/server';
        async function f(block: Block) {
          if (!block.isValid) return;
          await system.waitTicks(1);
          return block.typeId;
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
  ],
});
