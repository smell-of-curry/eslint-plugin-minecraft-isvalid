import rule from '../src/rules/require-chunk-loaded-check';
import { createRuleTester } from './rule-tester';

const ruleTester = createRuleTester();

ruleTester.run('require-chunk-loaded-check', rule, {
  valid: [
    {
      name: 'negative early-exit isChunkLoaded guard covers spawnEntity',
      code: `
        import { Entity } from '@minecraft/server';
        function sendOut(trainer: Entity) {
          if (!trainer.dimension.isChunkLoaded(trainer.location))
            throw new Error('unloaded');
          trainer.dimension.spawnEntity('minecraft:cow', trainer.location);
        }
      `,
    },
    {
      name: 'positive if guard covers setBlockType in consequent',
      code: `
        import { Dimension, Vector3 } from '@minecraft/server';
        function place(dimension: Dimension, loc: Vector3) {
          if (dimension.isChunkLoaded(loc)) {
            dimension.setBlockType(loc, 'minecraft:stone');
          }
        }
      `,
    },
    {
      name: 'logical and short-circuit guards the right operand',
      code: `
        import { Dimension, Vector3 } from '@minecraft/server';
        function place(dimension: Dimension, loc: Vector3) {
          dimension.isChunkLoaded(loc) &&
            dimension.setBlockType(loc, 'minecraft:stone');
        }
      `,
    },
    {
      name: 're-check after await is required and accepted',
      code: `
        import { Dimension, Vector3, system } from '@minecraft/server';
        async function place(dimension: Dimension, loc: Vector3) {
          if (!dimension.isChunkLoaded(loc)) return;
          await system.waitTicks(1);
          if (!dimension.isChunkLoaded(loc)) return;
          dimension.spawnEntity('minecraft:cow', loc);
        }
      `,
    },
    {
      name: 'sync forEach inherits outer chunk proof',
      code: `
        import { Dimension, Vector3 } from '@minecraft/server';
        function placeMany(dimension: Dimension, locs: Vector3[]) {
          for (const loc of locs) {
            if (!dimension.isChunkLoaded(loc)) continue;
            [loc].forEach(() => {
              dimension.setBlockType(loc, 'minecraft:stone');
            });
          }
        }
      `,
    },
    {
      name: 'Block.setType is not flagged (covered by isValid, not Dimension)',
      code: `
        import { Block } from '@minecraft/server';
        function breakBlock(block: Block) {
          block.setType('minecraft:air');
        }
      `,
    },
    {
      name: 'Dimension method without LocationInUnloadedChunkError is allowed',
      code: `
        import { Dimension } from '@minecraft/server';
        function list(dimension: Dimension) {
          return dimension.getPlayers();
        }
      `,
    },
    {
      name: 'await in early-exit invalid branch does not taint continuation',
      code: `
        import { Dimension, Vector3, system } from '@minecraft/server';
        async function place(dimension: Dimension, loc: Vector3) {
          if (!dimension.isChunkLoaded(loc)) {
            await system.waitTicks(1);
            return;
          }
          dimension.spawnEntity('minecraft:cow', loc);
        }
      `,
    },
    {
      name: 'destructure aliases match isChunkLoaded proof',
      code: `
        import { Block } from '@minecraft/server';
        function clear(block: Block) {
          const { dimension, location } = block;
          if (!dimension.isChunkLoaded(location)) return;
          dimension.setBlockType(location, 'minecraft:air');
        }
      `,
    },
    {
      name: 'Block.isValid proves chunk loaded for block.dimension/location',
      code: `
        import { Block } from '@minecraft/server';
        function clear(block: Block) {
          if (!block.isValid) return;
          block.dimension.setBlockType(block.location, 'minecraft:air');
        }
      `,
    },
    {
      name: 'Block.isValid plus destructure aliases covers Dimension ops',
      code: `
        import { Block } from '@minecraft/server';
        function clear(block: Block) {
          const { dimension, location } = block;
          if (!block.isValid) return;
          dimension.setBlockType(location, 'minecraft:air');
        }
      `,
    },
    {
      name: 'isLoadedBlock helper proves chunk loaded',
      code: `
        import { Block } from '@minecraft/server';
        declare function isLoadedBlock(block: Block): boolean;
        function clear(block: Block) {
          if (!isLoadedBlock(block)) return;
          block.dimension.setBlockType(block.location, 'minecraft:air');
        }
      `,
    },
    {
      name: 'Vector3Utils.add final location checked after bind',
      code: `
        import { Dimension, Vector3 } from '@minecraft/server';
        declare const Vector3Utils: { add(a: Vector3, b: Vector3): Vector3 };
        function fx(dimension: Dimension, center: Vector3) {
          const pos = Vector3Utils.add(center, { x: 0, y: 0.1, z: 0 });
          if (!dimension.isChunkLoaded(pos)) return;
          dimension.spawnParticle('minecraft:crop_growth_emitter', pos);
        }
      `,
    },
  ],
  invalid: [
    {
      name: 'spawnEntity without isChunkLoaded',
      code: `
        import { Entity } from '@minecraft/server';
        function sendOut(trainer: Entity) {
          trainer.dimension.spawnEntity('minecraft:cow', trainer.location);
        }
      `,
      errors: [{ messageId: 'missingChunkLoadedCheck' }],
    },
    {
      name: 'entity.isValid does not prove chunk loaded',
      code: `
        import { Entity } from '@minecraft/server';
        function sendOut(trainer: Entity) {
          if (!trainer.isValid) return;
          trainer.dimension.spawnEntity('minecraft:cow', trainer.location);
        }
      `,
      errors: [{ messageId: 'missingChunkLoadedCheck' }],
    },
    {
      name: 'await invalidates prior isChunkLoaded proof',
      code: `
        import { Dimension, Vector3, system } from '@minecraft/server';
        async function place(dimension: Dimension, loc: Vector3) {
          if (!dimension.isChunkLoaded(loc)) return;
          await system.waitTicks(1);
          dimension.spawnEntity('minecraft:cow', loc);
        }
      `,
      errors: [{ messageId: 'missingChunkLoadedCheck' }],
    },
    {
      name: 'deferred system.run does not see outer chunk proof',
      code: `
        import { Dimension, Vector3, system } from '@minecraft/server';
        function placeLater(dimension: Dimension, loc: Vector3) {
          if (!dimension.isChunkLoaded(loc)) return;
          system.run(() => {
            dimension.spawnEntity('minecraft:cow', loc);
          });
        }
      `,
      errors: [{ messageId: 'missingChunkLoadedCheck' }],
    },
    {
      name: 'mismatched location expression is not accepted',
      code: `
        import { Dimension, Vector3 } from '@minecraft/server';
        function place(dimension: Dimension, a: Vector3, b: Vector3) {
          if (!dimension.isChunkLoaded(a)) return;
          dimension.setBlockType(b, 'minecraft:stone');
        }
      `,
      errors: [{ messageId: 'missingChunkLoadedCheck' }],
    },
    {
      name: 'getBlock requires chunk loaded proof',
      code: `
        import { Dimension, Vector3 } from '@minecraft/server';
        function peek(dimension: Dimension, loc: Vector3) {
          return dimension.getBlock(loc);
        }
      `,
      errors: [{ messageId: 'missingChunkLoadedCheck' }],
    },
    {
      name: 'Vector3Utils.add does not inherit base location proof',
      code: `
        import { Dimension, Vector3 } from '@minecraft/server';
        declare const Vector3Utils: { add(a: Vector3, b: Vector3): Vector3 };
        function fx(dimension: Dimension, center: Vector3) {
          if (!dimension.isChunkLoaded(center)) return;
          dimension.spawnParticle(
            'minecraft:crop_growth_emitter',
            Vector3Utils.add(center, { x: 0.5, y: 1, z: 0.5 })
          );
        }
      `,
      errors: [{ messageId: 'missingChunkLoadedCheck' }],
    },
  ],
});
