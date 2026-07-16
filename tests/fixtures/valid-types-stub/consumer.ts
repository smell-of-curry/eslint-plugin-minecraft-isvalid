/// <reference path="./minecraft.d.ts" />
/// <reference path="../../../valid-types.d.ts" />
import type {} from '../../../valid-types.d.ts';

import type {
  ItemStack,
  ValidBlock,
  ValidEntity,
  ValidItemStack,
  ValidPlayer,
} from '@minecraft/server';
import { system, world } from '@minecraft/server';

function expectValidPlayer(_player: ValidPlayer): void {}
function expectValidEntity(_entity: ValidEntity): void {}
function expectValidBlock(_block: ValidBlock): void {}
function expectLegacyValidItemStack(_item: ValidItemStack): void {}

declare const itemStack: ItemStack;
expectLegacyValidItemStack(itemStack);

world.afterEvents.chatSend.subscribe(event => {
  expectValidPlayer(event.sender);
});

world.afterEvents.projectileHitEntity.subscribe(event => {
  expectValidEntity(event.projectile);
  const hit = event.getEntityHit();
  if (hit.entity) expectValidEntity(hit.entity);
});

world.afterEvents.playerSwingStart.subscribe(event => {
  expectValidPlayer(event.player);
});

world.afterEvents.playerGameModeChange.subscribe(event => {
  expectValidPlayer(event.player);
});

world.beforeEvents.playerGameModeChange.subscribe(event => {
  expectValidPlayer(event.player);
});

world.afterEvents.playerInventoryItemChange.subscribe(event => {
  expectValidPlayer(event.player);
});

// Optioned filter signals: native EntityEventOptions / EntityHurtBeforeEventOptions.
world.afterEvents.entityHitEntity.subscribe(
  ({ damagingEntity, hitEntity }) => {
    expectValidEntity(damagingEntity);
    expectValidEntity(hitEntity);
  },
  { entityTypes: ['minecraft:zombie'] }
);

world.beforeEvents.entityHurt.subscribe(
  ({ hurtEntity }) => {
    expectValidEntity(hurtEntity);
  },
  {}
);

// Native PlayerInteractWithEntityAfter has no options parameter.
world.afterEvents.playerInteractWithEntity.subscribe(
  ({ player, target }) => {
    expectValidPlayer(player);
    expectValidEntity(target);
  }
);

// No-options signal still brands payload Valid*.
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  expectValidEntity(entity);
});

system.beforeEvents.startup.subscribe(init => {
  init.blockComponentRegistry.registerCustomComponent('demo:block', {
    onPlayerInteract(event) {
      expectValidBlock(event.block);
      const neighbor = event.block.offset({ x: 1, y: 0, z: 0 });
      if (neighbor) expectValidBlock(neighbor);
    },
  });

  init.itemComponentRegistry.registerCustomComponent('demo:item', {
    onUseOn(event) {
      expectValidBlock(event.block);
      expectValidEntity(event.source);
    },
  });
});
