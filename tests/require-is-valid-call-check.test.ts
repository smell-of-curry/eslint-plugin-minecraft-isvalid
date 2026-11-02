import rule from '../src/rules/require-is-valid-call-check';
import { createRuleTester } from './rule-tester';

const ruleTester = createRuleTester();

ruleTester.run('require-is-valid-call-check', rule, {
  valid: [
    {
      name: 'negative early-exit isValid() covers allowJoin and disallowJoin',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function settle(ctx: AsyncPlayerJoinBeforeEvent, reason?: string) {
          if (!ctx.isValid()) return;
          if (reason !== undefined) ctx.disallowJoin(reason);
          else ctx.allowJoin();
        }
      `,
    },
    {
      name: 'positive if guard covers allowJoin in the consequent',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admit(ctx: AsyncPlayerJoinBeforeEvent) {
          if (ctx.isValid()) {
            ctx.allowJoin();
          }
        }
      `,
    },
    {
      name: 'logical and short-circuit guards the right operand',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admit(ctx: AsyncPlayerJoinBeforeEvent) {
          ctx.isValid() && ctx.allowJoin();
        }
      `,
    },
    {
      name: 're-check after await is accepted',
      code: `
        import { beforeEvents } from '@minecraft/server-admin';
        beforeEvents.asyncPlayerJoin.subscribe(async ctx => {
          await Promise.resolve();
          if (!ctx.isValid()) return;
          ctx.allowJoin();
        });
      `,
    },
    {
      name: 'await inside the invalid early-exit branch does not taint the rest',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        async function admit(ctx: AsyncPlayerJoinBeforeEvent) {
          if (!ctx.isValid()) {
            await Promise.resolve();
            return;
          }
          ctx.allowJoin();
        }
      `,
    },
    {
      name: 'sync forEach inherits the outer isValid() proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admit(events: AsyncPlayerJoinBeforeEvent[]) {
          for (const ctx of events) {
            if (!ctx.isValid()) continue;
            [ctx].forEach(() => {
              ctx.allowJoin();
            });
          }
        }
      `,
    },
    {
      name: 'for-of without await keeps the isValid() proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admit(events: AsyncPlayerJoinBeforeEvent[]) {
          for (const ctx of events) {
            if (!ctx.isValid()) continue;
            ctx.allowJoin();
          }
        }
      `,
    },
    {
      name: 'name read and a method without DisconnectedError are allowed',
      code: `
        import {
          AsyncPlayerJoinBeforeEvent,
          AsyncTransferBeforeEvent,
        } from '@minecraft/server-admin';
        function peek(
          ctx: AsyncPlayerJoinBeforeEvent,
          transfer: AsyncTransferBeforeEvent
        ) {
          return ctx.name + transfer.label();
        }
      `,
    },
    {
      name: 'alias shares the isValid() proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admit(ctx: AsyncPlayerJoinBeforeEvent) {
          const event = ctx;
          if (!event.isValid()) return;
          ctx.allowJoin();
        }
      `,
    },
    {
      name: 'future callback method is covered once isValid() is called',
      code: `
        import { AsyncTransferBeforeEvent } from '@minecraft/server-admin';
        function accept(transfer: AsyncTransferBeforeEvent) {
          if (!transfer.isValid()) return;
          transfer.accept();
        }
      `,
    },
    {
      name: 'disconnect is covered by the same isValid() proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function kick(ctx: AsyncPlayerJoinBeforeEvent) {
          if (!ctx.isValid()) return;
          ctx.disconnect('banned');
        }
      `,
    },
  ],
  invalid: [
    {
      name: 'allowJoin after await with no isValid() call',
      code: `
        import { beforeEvents } from '@minecraft/server-admin';
        beforeEvents.asyncPlayerJoin.subscribe(async ctx => {
          await Promise.resolve();
          ctx.allowJoin();
        });
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
    {
      name: 'catch retry of allowJoin is still unchecked',
      code: `
        import { beforeEvents } from '@minecraft/server-admin';
        beforeEvents.asyncPlayerJoin.subscribe(async ctx => {
          await Promise.resolve();
          try {
            ctx.allowJoin();
          } catch {
            ctx.allowJoin();
          }
        });
      `,
      errors: [
        { messageId: 'missingIsValidCall' },
        { messageId: 'missingIsValidCall' },
      ],
    },
    {
      name: 'await invalidates a prior isValid() proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        async function admit(ctx: AsyncPlayerJoinBeforeEvent) {
          if (!ctx.isValid()) return;
          await Promise.resolve();
          ctx.allowJoin();
        }
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
    {
      name: 'property read of isValid is not a proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admit(ctx: AsyncPlayerJoinBeforeEvent) {
          if (!ctx.isValid) return;
          ctx.allowJoin();
        }
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
    {
      name: 'deferred system.run does not see the outer proof',
      code: `
        import { system } from '@minecraft/server';
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admitLater(ctx: AsyncPlayerJoinBeforeEvent) {
          if (!ctx.isValid()) return;
          system.run(() => {
            ctx.allowJoin();
          });
        }
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
    {
      name: 'system.runTimeout does not see the outer proof',
      code: `
        import { system } from '@minecraft/server';
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admitLater(ctx: AsyncPlayerJoinBeforeEvent) {
          if (!ctx.isValid()) return;
          system.runTimeout(() => {
            ctx.disallowJoin('banned');
          });
        }
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
    {
      name: 'for-of await body invalidates the isValid() proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        async function admit(events: AsyncPlayerJoinBeforeEvent[]) {
          for (const ctx of events) {
            if (!ctx.isValid()) continue;
            await Promise.resolve();
            ctx.allowJoin();
          }
        }
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
    {
      name: 'a different receiver is not a proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admit(
          ctx: AsyncPlayerJoinBeforeEvent,
          other: AsyncPlayerJoinBeforeEvent
        ) {
          if (!other.isValid()) return;
          ctx.allowJoin();
        }
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
    {
      name: 'future callback method is discovered from DisconnectedError docs',
      code: `
        import { AsyncTransferBeforeEvent } from '@minecraft/server-admin';
        function accept(transfer: AsyncTransferBeforeEvent) {
          transfer.accept();
        }
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
    {
      name: 'unstable receiver cannot reuse an isValid() proof',
      code: `
        import { AsyncPlayerJoinBeforeEvent } from '@minecraft/server-admin';
        function admit(getCtx: () => AsyncPlayerJoinBeforeEvent) {
          if (!getCtx().isValid()) return;
          getCtx().allowJoin();
        }
      `,
      errors: [{ messageId: 'missingIsValidCall' }],
    },
  ],
});
