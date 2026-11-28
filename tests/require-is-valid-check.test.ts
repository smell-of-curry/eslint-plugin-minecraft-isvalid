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
      name: 'getEntities loop variable revalidated before use',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          for (const entity of world.getDimension('overworld').getEntities()) {
            if (!entity.isValid) continue;
            entity.kill();
          }
        }
      `,
    },
    {
      name: 'getEntity result guarded before use',
      code: `
        import { world } from '@minecraft/server';
        function f(id: string) {
          const entity = world.getEntity(id);
          if (!entity?.isValid) return;
          entity.kill();
        }
      `,
    },
    {
      name: 'inventory container from getComponent is branded ValidContainer',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          const inventory = player.getComponent('inventory');
          if (!inventory) return;
          return inventory.container.size;
        }
      `,
    },
    {
      name: 'inventory container alias from getComponent is branded ValidContainer',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          const inventory = player.getComponent('inventory');
          if (!inventory) return;
          const container = inventory.container;
          return container.size;
        }
      `,
    },
    {
      name: 'ItemStack.getComponent return is branded for sync use',
      code: `
        import { ItemStack } from '@minecraft/server';
        function f(item: ItemStack) {
          const potion = item.getComponent('potion');
          if (!potion) return false;
          return potion.potionEffectType.id;
        }
      `,
    },
    {
      name: 'ItemStack.getComponent enchantable is branded for sync use',
      code: `
        import { ItemStack } from '@minecraft/server';
        function f(item: ItemStack) {
          const enchantable = item.getComponent('minecraft:enchantable');
          if (!enchantable) return;
          enchantable.addEnchantment({ type: { id: 'sharpness' }, level: 1 });
        }
      `,
    },
    {
      name: 'inventory container via optional chain from getComponent is branded',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          const container = player.getComponent('inventory')?.container;
          if (!container) return 0;
          return container.size;
        }
      `,
    },
    {
      name: 'onScreenDisplay from ValidPlayer is branded ValidScreenDisplay',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          player.onScreenDisplay.setActionBar('hi');
        }
      `,
    },
    {
      name: 'onScreenDisplay alias from ValidPlayer is branded for sync use',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          const display = player.onScreenDisplay;
          display.setTitle('hi');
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
      name: 'entity-subject after-event payload guarded with isValid',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityHurt.subscribe(event => {
          if (!event.hurtEntity.isValid) return;
          event.hurtEntity.kill();
        });
      `,
    },
    {
      name: 'pre-validated event callback parameter used directly',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityHitEntity.subscribe(event => {
          event.hitEntity.kill();
        });
      `,
    },
    {
      name: 'destructured ValidEventCallback player trusted without annotation',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.playerSpawn.subscribe(({ player }) => {
          player.kill();
        });
      `,
    },
    {
      name: 'ValidEventCallback player member trusted without annotation',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.playerSpawn.subscribe(event => {
          event.player.kill();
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
      name: 'instanceof Player on branded event damagingEntity stays known-valid',
      code: `
        import { Player, world } from '@minecraft/server';
        world.afterEvents.entityHitEntity.subscribe(
          ({ damagingEntity }) => {
            if (!(damagingEntity instanceof Player)) return;
            damagingEntity.sendMessage('hit');
          },
          { entityTypes: ['minecraft:player'] }
        );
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
      name: 'branded sync alias is known valid at declaration',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          const alias = player;
          alias.kill();
        }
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
    {
      name: 'ValidPlayer param rechecked after await then used',
      code: `
        import { system, type ValidPlayer } from '@minecraft/server';
        async function f(player: ValidPlayer) {
          await system.waitTicks(1);
          if (!player.isValid) return;
          player.kill();
        }
      `,
    },
    {
      name: 'branded getAllPlayers entity revalidated after yield then used',
      code: `
        import { world } from '@minecraft/server';
        function* clearLag() {
          for (const entity of world.getAllPlayers()) {
            yield;
            if (!entity.isValid) continue;
            entity.kill();
          }
        }
      `,
    },
    {
      name: 'positive if guard covers unbraced consequent',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          if (player.isValid) player.kill();
        }
      `,
    },
    {
      name: 'positive if guard covers braced consequent',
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
      name: 'logical and short-circuit guards the right operand',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          player.isValid && player.kill();
        }
      `,
    },
    {
      name: 'optional isValid and short-circuit guards the right operand',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          player?.isValid && player.kill();
        }
      `,
    },
    {
      name: 'ternary consequent is guarded by positive isValid test',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          return player.isValid ? player.name : 'gone';
        }
      `,
    },
    {
      name: 'guard established after await protects later chained operand',
      code: `
        import { Player } from '@minecraft/server';
        async function f(player: Player) {
          (await Promise.resolve(true)) &&
            player.isValid &&
            player.kill();
        }
      `,
    },
    {
      name: 'guard established after await in ternary test protects consequent',
      code: `
        import { Player } from '@minecraft/server';
        async function f(player: Player) {
          return (await Promise.resolve(true)) && player.isValid
            ? player.kill()
            : undefined;
        }
      `,
    },
    {
      name: 'await in early-exit invalid branch does not taint the valid path',
      code: `
        import { Player, system } from '@minecraft/server';
        async function f(player: Player) {
          if (!player.isValid) {
            await system.waitTicks(1);
            return;
          }
          player.kill();
        }
      `,
    },
    {
      name: 'await in unrelated early-exit branch preserves prior isValid guard',
      code: `
        import { Player, system } from '@minecraft/server';
        async function f(player: Player) {
          if (!player.isValid) return;
          if (player.name === 'skip') {
            await system.waitTicks(1);
            return;
          }
          player.kill();
        }
      `,
    },
    {
      name: 'await in early-return branch does not poison branded member continuation',
      code: `
        import { system, type ValidPlayer } from '@minecraft/server';
        async function f(player: ValidPlayer, skip: boolean) {
          const viewed = player.getBlockFromViewDirection();
          if (!viewed) return;
          if (skip) {
            if (!viewed.block.isValid) return;
            await system.waitTicks(1);
            return;
          }
          return viewed.block.location.x;
        }
      `,
    },
    {
      name: 'branded member path from getBlockFromViewDirection is trusted sync',
      code: `
        import { type ValidPlayer } from '@minecraft/server';
        function f(player: ValidPlayer) {
          const viewed = player.getBlockFromViewDirection();
          if (!viewed) return;
          return viewed.block.location.x;
        }
      `,
    },
    {
      name: 'fresh branded member after await+recheck is trusted',
      code: `
        import { system, type ValidPlayer } from '@minecraft/server';
        async function f(player: ValidPlayer) {
          await system.waitTicks(1);
          if (!player.isValid) return;
          const viewed = player.getBlockFromViewDirection();
          if (!viewed) return;
          return viewed.block.location.x;
        }
      `,
    },
    {
      name: 'entitySpawn payload guarded before unsafe use',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entitySpawn.subscribe(({ entity }) => {
          if (!entity.isValid) return;
          entity.getComponent('minecraft:health');
        });
      `,
    },
    {
      name: 'entityLoad payload safe properties need no guard',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityLoad.subscribe(({ entity }) => {
          return entity.id + entity.typeId;
        });
      `,
    },
    {
      name: 'while test isValid covers the body until await',
      code: `
        import { system, world } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          while (Date.now() < 1 && player.isValid) {
            player.sendMessage('x');
            await system.waitTicks(1);
          }
        }
      `,
    },
    {
      name: 'for test isValid covers the body until await',
      code: `
        import { system, world } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          for (; player.isValid; ) {
            player.sendMessage('x');
            await system.waitTicks(1);
          }
        }
      `,
    },
    {
      name: 'in-loop isValid check covers the use before await',
      code: `
        import { system, world } from '@minecraft/server';
        async function f(items: string[]) {
          const player = world.getAllPlayers()[0];
          for (const item of items) {
            if (!player.isValid) return;
            player.sendMessage(item);
            await system.waitTicks(1);
          }
        }
      `,
    },
    {
      name: 'passing a plain handle to an unbranded parameter is the callee',
      code: `
        import { Entity } from '@minecraft/server';
        function handle(entity: Entity, typeId: string): void {
          if (!entity.isValid) return;
          void typeId;
        }
        function fanout(entity: Entity) {
          handle(entity, entity.typeId);
        }
      `,
    },
    {
      name: 'passing a handle to a structural id parameter is not a native use',
      code: `
        import { Entity } from '@minecraft/server';
        function isOnOwnBike(
          ridden: { readonly id: string } | undefined | null
        ): boolean {
          return ridden?.id === 'bike';
        }
        function sample(ridden: Entity | null) {
          if (isOnOwnBike(ridden)) return;
        }
      `,
    },
    {
      name: 'acting player on a block event stays branded',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.playerBreakBlock.subscribe(event => {
          event.player.sendMessage('x');
        });
      `,
    },
  ],
  invalid: [
    {
      name: 'entitySpawn payload requires an isValid check',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entitySpawn.subscribe(({ entity }) => {
          entity.getComponent('minecraft:health');
        });
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'entityLoad payload requires an isValid check',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityLoad.subscribe(({ entity }) => {
          entity.kill();
        });
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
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
      name: 'getEntities loop variable requires an isValid check (unbranded query)',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          for (const entity of world.getDimension('overworld').getEntities()) {
            entity.kill();
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'getEntity result requires an isValid check (unbranded query)',
      code: `
        import { world } from '@minecraft/server';
        function f(id: string) {
          const entity = world.getEntity(id);
          entity?.kill();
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
      name: 'branded system.run capture requires revalidation inside callback',
      code: `
        import { world, system } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          system.run(() => {
            player.kill();
          });
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'branded Promise.then capture requires revalidation inside callback',
      code: `
        import { world } from '@minecraft/server';
        function f() {
          const player = world.getAllPlayers()[0];
          Promise.resolve().then(() => {
            player.kill();
          });
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'nested event then system.run capture requires revalidation',
      code: `
        import { world, system } from '@minecraft/server';
        world.afterEvents.entityHitEntity.subscribe(event => {
          system.run(() => {
            event.hitEntity.kill();
          });
        });
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'plain entity-subject after-event payload requires isValid check',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityHurt.subscribe(event => {
          event.hurtEntity.kill();
        });
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'plain alias is not known valid at declaration',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          const alias = player;
          alias.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'guard before deferred does not carry across the callback boundary',
      code: `
        import { Player, system } from '@minecraft/server';
        function f(player: Player) {
          if (!player.isValid) return;
          system.run(() => {
            player.kill();
          });
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'branded handle used before await inside a for loop needs a check',
      code: `
        import { system, world } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          for (let index = 0; index < 2; index++) {
            player.sendMessage('x');
            await system.waitTicks(1);
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'while test isValid does not cover a use after await',
      code: `
        import { system, world } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          while (player.isValid) {
            await system.waitTicks(1);
            player.sendMessage('x');
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'branded handle used before await inside a while loop needs a check',
      code: `
        import { system, world } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          while (true) {
            player.sendMessage('x');
            await system.waitTicks(1);
            break;
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'branded handle used before await inside a for-of loop needs a check',
      code: `
        import { system, world } from '@minecraft/server';
        async function f(items: string[]) {
          const player = world.getAllPlayers()[0];
          for (const item of items) {
            player.sendMessage(item);
            await system.waitTicks(1);
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'guard before an awaiting loop does not cover the next iteration',
      code: `
        import { Player, system } from '@minecraft/server';
        async function f(player: Player) {
          if (!player.isValid) return;
          for (let index = 0; index < 2; index++) {
            player.sendMessage('x');
            await system.waitTicks(1);
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'passing a stale branded handle to a Valid parameter is reported',
      code: `
        import { system, world, type ValidPlayer } from '@minecraft/server';
        function take(player: ValidPlayer) {
          player.sendMessage('x');
        }
        async function f() {
          const player = world.getAllPlayers()[0];
          await system.waitTicks(1);
          take(player);
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'native call argument is still reported',
      code: `
        import { Entity, EntityRideableComponent } from '@minecraft/server';
        function mount(rideable: EntityRideableComponent, rider: Entity) {
          if (!rideable.isValid) return;
          rideable.addRider(rider);
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'event payload block requires an isValid check',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.playerBreakBlock.subscribe(event => {
          event.block.setType('minecraft:air');
        });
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
    {
      name: 'ValidPlayer param used after await without recheck',
      code: `
        import { system, type ValidPlayer } from '@minecraft/server';
        async function f(player: ValidPlayer) {
          await system.waitTicks(1);
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'branded local used after await without recheck',
      code: `
        import { world, system } from '@minecraft/server';
        async function f() {
          const player = world.getAllPlayers()[0];
          await system.waitTicks(1);
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'logical and guard does not survive await in chained left operand',
      code: `
        import { Player } from '@minecraft/server';
        async function f(player: Player) {
          player.isValid &&
            (await Promise.resolve(true)) &&
            player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'ternary guard does not survive await in its test',
      code: `
        import { Player } from '@minecraft/server';
        async function f(player: Player) {
          return player.isValid && (await Promise.resolve(true))
            ? player.kill()
            : undefined;
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'logical and guard does not survive yield in chained left operand',
      code: `
        import { Player } from '@minecraft/server';
        function* f(player: Player) {
          player.isValid && (yield true) && player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'plain reference requires revalidation after yield',
      code: `
        import { Player } from '@minecraft/server';
        function* f(player: Player) {
          if (!player.isValid) return;
          yield;
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'branded getAllPlayers entity requires revalidation after yield',
      code: `
        import { world } from '@minecraft/server';
        function* clearLag() {
          for (const entity of world.getAllPlayers()) {
            yield;
            entity.kill();
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'await before labeled break invalidates continuation after loop',
      code: `
        import { Player, system } from '@minecraft/server';
        async function f(player: Player) {
          if (!player.isValid) return;
          outer: for (;;) {
            await system.waitTicks(1);
            break outer;
          }
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'await before continue invalidates a later loop iteration',
      code: `
        import { Player, system } from '@minecraft/server';
        async function f(player: Player) {
          if (!player.isValid) return;
          for (let i = 0; i < 2; i++) {
            if (i === 0) {
              await system.waitTicks(1);
              continue;
            }
            player.kill();
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'positive if guard does not leak past the consequent',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          if (player.isValid) player.kill();
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'logical and guard does not leak past the expression',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          player.isValid && player.kill();
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'ternary alternate is not covered by positive isValid test',
      code: `
        import { Player } from '@minecraft/server';
        function f(player: Player) {
          return player.isValid ? 'ok' : player.name;
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'await on continuation path still clears early-return isValid guard',
      code: `
        import { Player, system } from '@minecraft/server';
        async function f(player: Player) {
          if (!player.isValid) return;
          else await system.waitTicks(1);
          player.kill();
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
    {
      name: 'branded member root obtained before await still needs recheck',
      code: `
        import { system, type ValidPlayer } from '@minecraft/server';
        async function f(player: ValidPlayer) {
          const viewed = player.getBlockFromViewDirection();
          await system.waitTicks(1);
          if (!viewed) return;
          return viewed.block.location.x;
        }
      `,
      errors: [{ messageId: 'missingIsValidCheck' }],
    },
  ],
});
