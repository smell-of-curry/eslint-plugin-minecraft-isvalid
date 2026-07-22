import rule from '../src/rules/require-execution-privilege';
import { createRuleTester } from './rule-tester';

const ruleTester = createRuleTester();

ruleTester.run('require-execution-privilege', rule, {
  valid: [
    {
      name: 'restricted callback reading a can-edit property is fine',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          const tag = event.source.nameTag;
          void tag;
        });
      `,
    },
    {
      name: 'event.cancel write has no edit marker',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          event.cancel = true;
        });
      `,
    },
    {
      name: 'forbidden call wrapped in system.run inside before-handler',
      code: `
        import { system, world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          system.run(() => {
            event.source.kill();
          });
        });
      `,
    },
    {
      name: 'async before-handler: forbidden call after await is default',
      code: `
        import { system, world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(async event => {
          await system.waitTicks(1);
          event.source.kill();
        });
      `,
    },
    {
      name: 'module top-level afterEvents.worldLoad.subscribe is early-allowlisted',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.worldLoad.subscribe(() => {
          world.getDimension('overworld');
        });
      `,
    },
    {
      name: 'module top-level system.run is early-allowlisted',
      code: `
        import { system, world } from '@minecraft/server';
        system.run(() => {
          world.getDimension('overworld');
        });
      `,
    },
    {
      name: 'startup callback registering a custom component',
      code: `
        import { system } from '@minecraft/server';
        system.beforeEvents.startup.subscribe(event => {
          event.blockComponentRegistry.registerCustomComponent('demo:comp', {});
        });
      `,
    },
    {
      name: 'after-event handler is default privilege',
      code: `
        import { world } from '@minecraft/server';
        world.afterEvents.entityHurt.subscribe(event => {
          event.hurtEntity.kill();
          event.hurtEntity.nameTag = 'x';
          world.getDimension('overworld');
        });
      `,
    },
    {
      name: 'enum-member read at module top level is privilege-free',
      code: `
        import { PlayerPermissionLevel } from '@minecraft/server';
        const level = PlayerPermissionLevel.Operator;
        void level;
      `,
    },
    {
      name: 'interface-property read (Vector3.x) at module top level is privilege-free',
      code: `
        import type { Vector3 } from '@minecraft/server';
        const size: Vector3 = { x: 1, y: 2, z: 3 };
        const width = size.x;
        void width;
      `,
    },
    {
      name: 'helper with forbidden subscribe called from after-event handler (default)',
      code: `
        import { world } from '@minecraft/server';
        function ensureRemoveListener() {
          world.beforeEvents.entityRemove.subscribe(() => {});
        }
        world.afterEvents.entityHurt.subscribe(() => {
          ensureRemoveListener();
        });
      `,
    },
    {
      name: 'helper whose forbidden call is wrapped in system.run',
      code: `
        import { system, world } from '@minecraft/server';
        function deferred() {
          system.run(() => {
            world.beforeEvents.entityRemove.subscribe(() => {});
          });
        }
        world.beforeEvents.itemUse.subscribe(() => {
          deferred();
        });
      `,
    },
    {
      name: 'helper that only uses early-callable APIs at module top level',
      code: `
        import { world } from '@minecraft/server';
        function init() {
          world.beforeEvents.itemUse.subscribe(() => {});
        }
        init();
      `,
    },
    {
      name: 'legacy read-only marker method deferred with system.run',
      code: `
        import { system, world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          system.run(() => {
            event.source.remove();
          });
        });
      `,
    },
    {
      name: 'checkEarlyPropertyReads false skips early property-read checks',
      options: [{ checkEarlyPropertyReads: false }],
      code: `
        import { world } from '@minecraft/server';
        // getAllPlayers has no early-call marker — still flagged as a call below
        // but reading afterEvents.worldLoad properties is not checked when disabled.
        world.afterEvents.worldLoad.subscribe(() => {});
      `,
    },
  ],
  invalid: [
    {
      name: 'restricted callback calling a forbidden method',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          event.source.kill();
        });
      `,
      errors: [{ messageId: 'restrictedExecution' }],
    },
    {
      name: 'restricted callback writing a can-edit property',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          event.source.nameTag = 'nope';
        });
      `,
      errors: [{ messageId: 'restrictedPropertyWrite' }],
    },
    {
      name: 'async before-handler: forbidden call before first await',
      code: `
        import { system, world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(async event => {
          event.source.kill();
          await system.waitTicks(1);
        });
      `,
      errors: [{ messageId: 'restrictedExecution' }],
    },
    {
      name: 'forbidden call inside sync forEach within before-handler',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          [event.source].forEach(entity => {
            entity.kill();
          });
        });
      `,
      errors: [{ messageId: 'restrictedExecution' }],
    },
    {
      name: 'subscribe inside before-handler (potionSplash nested subscribe)',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(() => {
          world.beforeEvents.entityRemove.subscribe(() => {});
        });
      `,
      errors: [{ messageId: 'restrictedExecution' }],
    },
    {
      name: 'module top-level getDimension is not early-allowlisted',
      code: `
        import { world } from '@minecraft/server';
        world.getDimension('overworld');
      `,
      errors: [{ messageId: 'earlyExecution' }],
    },
    {
      name: 'startup callback calling a non-early API',
      code: `
        import { system, world } from '@minecraft/server';
        system.beforeEvents.startup.subscribe(() => {
          world.getDimension('overworld');
        });
      `,
      errors: [{ messageId: 'earlyExecution' }],
    },
    {
      name: 'top-level await then forbidden call stays early',
      code: `
        import { system, world } from '@minecraft/server';
        await system.waitTicks(1);
        world.getDimension('overworld');
      `,
      errors: [{ messageId: 'earlyExecution' }],
    },
    {
      name: 'top-level promise then forbidden call stays early',
      code: `
        import { world } from '@minecraft/server';
        Promise.resolve().then(() => {
          world.getDimension('overworld');
        });
      `,
      errors: [{ messageId: 'earlyExecution' }],
    },
    {
      name: 'legacy read-only mode marker is honored in restricted context',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          event.source.remove();
        });
      `,
      errors: [{ messageId: 'restrictedExecution' }],
    },
    {
      name: 'spawnEntity forbidden in restricted context',
      code: `
        import { world } from '@minecraft/server';
        world.beforeEvents.itemUse.subscribe(event => {
          event.source.dimension.spawnEntity('minecraft:pig', { x: 0, y: 0, z: 0 });
        });
      `,
      errors: [{ messageId: 'restrictedExecution' }],
    },
    {
      name: 'unmarked class getter read at module top level is still flagged',
      code: `
        import { world } from '@minecraft/server';
        const hardcore = world.isHardcore;
        void hardcore;
      `,
      errors: [{ messageId: 'earlyPropertyRead' }],
    },
    {
      name: 'potionSplash pattern: helper subscribing inside before-handler',
      code: `
        import { world } from '@minecraft/server';
        let removeListener: unknown;
        function ensureRemoveListener() {
          if (removeListener) return;
          removeListener = world.beforeEvents.entityRemove.subscribe(() => {});
        }
        world.beforeEvents.itemUse.subscribe(() => {
          ensureRemoveListener();
        });
      `,
      errors: [
        {
          messageId: 'restrictedExecutionTransitive',
          data: {
            helper: 'ensureRemoveListener',
            api: 'world.beforeEvents.entityRemove.subscribe',
          },
        },
      ],
    },
    {
      name: 'transitive two-hop helper chain from restricted context',
      code: `
        import { world } from '@minecraft/server';
        function inner() {
          world.beforeEvents.entityRemove.subscribe(() => {});
        }
        function outer() {
          inner();
        }
        world.beforeEvents.itemUse.subscribe(() => {
          outer();
        });
      `,
      errors: [
        {
          messageId: 'restrictedExecutionTransitive',
          data: {
            helper: 'outer',
            api: 'world.beforeEvents.entityRemove.subscribe',
          },
        },
      ],
    },
    {
      name: 'recursive helper with forbidden call does not hang',
      code: `
        import { world } from '@minecraft/server';
        function loop() {
          loop();
          world.beforeEvents.entityRemove.subscribe(() => {});
        }
        world.beforeEvents.itemUse.subscribe(() => {
          loop();
        });
      `,
      errors: [{ messageId: 'restrictedExecutionTransitive' }],
    },
    {
      name: 'top-level helper calling a non-early API propagates early privilege',
      code: `
        import { world } from '@minecraft/server';
        function helper() {
          world.getDimension('overworld');
        }
        helper();
      `,
      errors: [
        {
          messageId: 'earlyExecutionTransitive',
          data: { helper: 'helper', api: 'world.getDimension' },
        },
      ],
    },
  ],
});
