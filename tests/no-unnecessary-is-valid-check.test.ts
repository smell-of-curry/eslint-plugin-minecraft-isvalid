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
      name: 'isValid check on an unbranded getEntity result is required',
      code: `
        import { world } from '@minecraft/server';
        function f(id: string) {
          const entity = world.getEntity(id);
          if (entity && entity.isValid) {
            entity.kill();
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
    {
      name: 'isValid check inside deferred callback on nested event capture is allowed',
      code: `
        import { world, system } from '@minecraft/server';
        world.afterEvents.entityHurt.subscribe(event => {
          system.run(() => {
            if (event.hurtEntity.isValid) {
              event.hurtEntity.kill();
            }
          });
        });
      `,
    },
    {
      name: 'branded reference re-checked after a yield is legitimate',
      code: `
        import { world } from '@minecraft/server';
        function* f() {
          const player = world.getAllPlayers()[0];
          yield;
          if (player.isValid) {
            player.kill();
          }
        }
      `,
    },
    {
      name: 'isValid inside awaiting early-return branch remains legitimate',
      code: `
        import { world, system } from '@minecraft/server';
        async function f(skip: boolean) {
          const player = world.getAllPlayers()[0];
          if (skip) {
            await system.waitTicks(1);
            if (player.isValid) player.kill();
            return;
          }
          player.kill();
        }
      `,
    },
    {
      name: 'isValid after await and labeled break remains legitimate',
      code: `
        import { world, system } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          outer: for (;;) {
            await system.waitTicks(1);
            break outer;
          }
          if (player.isValid) player.kill();
        }
      `,
    },
    {
      name: 'instanceof then await still needs isValid recheck',
      code: `
        import { Player, system, world } from '@minecraft/server';
        world.afterEvents.entityHitEntity.subscribe(
          async ({ damagingEntity }) => {
            if (!(damagingEntity instanceof Player)) return;
            await system.waitTicks(1);
            if (!damagingEntity.isValid) return;
            damagingEntity.sendMessage('hit');
          }
        );
      `,
    },
    {
      name: 'isValid in catch after try body remains legitimate',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityHitEntity.subscribe(({ damagingEntity }) => {
          try {
            damagingEntity.kill();
          } catch {
            if (!damagingEntity.isValid) return;
            damagingEntity.kill();
          }
        });
      `,
    },
    {
      name: 'entitySpawn payload isValid check is required',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entitySpawn.subscribe(({ entity }) => {
          if (!entity.isValid) return;
          entity.remove();
        });
      `,
    },
    {
      name: 'event payload block isValid check is required',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.playerBreakBlock.subscribe(event => {
          if (!event.block.isValid) {
            event.cancel = true;
            return;
          }
          event.block.setType('minecraft:air');
        });
      `,
    },
    {
      name: 'isValid on a branded handle at the top of an awaiting for-of is required',
      code: `
        import { system, world } from '@minecraft/server';
        async function f(stacks: string[]) {
          const player = world.getAllPlayers()[0];
          for (const stack of stacks) {
            if (!player.isValid) break;
            void stack;
            await system.waitTicks(1);
          }
        }
      `,
    },
    {
      name: 'isValid on a branded handle at the top of an awaiting for loop is required',
      code: `
        import { system, world } from '@minecraft/server';
        async function f(total: number) {
          const player = world.getAllPlayers()[0];
          for (let index = 0; index < total; index++) {
            if (!player.isValid) return;
            await system.waitTicks(1);
          }
        }
      `,
    },
    {
      name: 'isValid on a branded handle at the top of an awaiting while loop is required',
      code: `
        import { system, world } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          while (player.isValid) {
            await system.waitTicks(1);
            break;
          }
        }
      `,
    },
    {
      name: 'entityLoad payload isValid check is required',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityLoad.subscribe(({ entity }) => {
          if (!entity.isValid) return;
          entity.kill();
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
      name: 'isValid on freshly-read inventory container is unnecessary',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          const inventory = player.getComponent('inventory');
          if (!inventory) return;
          if (!inventory.container.isValid) return;
          return inventory.container.size;
        }
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
    {
      name: 'isValid on ValidPlayer.onScreenDisplay is unnecessary',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          if (!player.onScreenDisplay.isValid) return;
          player.onScreenDisplay.setActionBar('hi');
        }
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
    {
      name: 'isValid on onScreenDisplay alias from ValidPlayer is unnecessary',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          const display = player.onScreenDisplay;
          if (!display.isValid) return;
          display.setActionBar('hi');
        }
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
    {
      name: 'isValid on ItemStack.getComponent return is unnecessary',
      code: `
        import { ItemStack } from '@minecraft/server';
        function f(item: ItemStack) {
          const potion = item.getComponent('potion');
          if (!potion) return false;
          if (!potion.isValid) return false;
          return potion.potionEffectType.id;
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
    {
      name: 'early-return await does not taint branded continuation',
      code: `
        import { world, system } from '@minecraft/server';
        async function f(skip: boolean) {
          const player = world.getAllPlayers()[0];
          if (skip) {
            await system.waitTicks(1);
            return;
          }
          if (player.isValid) player.kill();
        }
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
    {
      name: 'isValid on a handle declared inside an awaiting loop is still unnecessary',
      code: `
        import { system, world } from '@minecraft/server';
        async function f(ids: string[]) {
          for (const id of ids) {
            const player = world.getAllPlayers()[0];
            if (player.isValid) player.sendMessage(id);
            await system.waitTicks(1);
          }
        }
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
    {
      name: 'isValid on the acting player of a block event is unnecessary',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.playerBreakBlock.subscribe(event => {
          if (!event.player.isValid) return;
          event.player.sendMessage('x');
        });
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
    {
      name: 'instanceof Player on branded event entity does not require isValid',
      code: `
        import { Player, world } from '@minecraft/server';
        world.afterEvents.entityHitEntity.subscribe(
          ({ damagingEntity }) => {
            if (!(damagingEntity instanceof Player)) return;
            if (!damagingEntity.isValid) return;
            damagingEntity.sendMessage('hit');
          },
          { entityTypes: ['minecraft:player'] }
        );
      `,
      errors: [{ messageId: 'unnecessaryIsValidCheck' }],
    },
  ],
});
