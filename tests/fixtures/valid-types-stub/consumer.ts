/// <reference path="./minecraft.d.ts" />
/// <reference path="../../../valid-types.d.ts" />
import type {} from '../../../valid-types.d.ts';

import type {
  Entity,
  ItemPotionComponent,
  ItemStack,
  ValidBlock,
  ValidContainer,
  ValidEntity,
  ValidItemStack,
  ValidMinecraftReference,
  ValidPlayer,
} from '@minecraft/server';
import { system, world } from '@minecraft/server';

function expectValidPlayer(_player: ValidPlayer): void {}
function expectValidEntity(_entity: ValidEntity): void {}
function expectValidBlock(_block: ValidBlock): void {}
function expectValidContainer(_container: ValidContainer): void {}
function expectValidItemPotion(
  _component: ValidMinecraftReference<ItemPotionComponent>
): void {}
function expectLegacyValidItemStack(_item: ValidItemStack): void {}

declare const itemStack: ItemStack;
expectLegacyValidItemStack(itemStack);

// getComponent('inventory') returns ValidEntityInventoryComponent with a
// branded container (class property merge cannot rewrite `.container` alone).
declare const entity: Entity;
const inventory = entity.getComponent('inventory');
if (inventory) {
  expectValidContainer(inventory.container);
  type ContainerHasBrand =
    '__validMinecraftReferenceBrand' extends keyof typeof inventory.container
      ? true
      : false;
  const _containerBrand: ContainerHasBrand = true;
  void _containerBrand;
}

// Fresh ItemStack.getComponent returns are branded Valid*.
const potion = itemStack.getComponent('potion');
if (potion) expectValidItemPotion(potion);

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

world.beforeEvents.entityHurt.subscribe(({ hurtEntity }) => {
  expectValidEntity(hurtEntity);
}, {});

// Native PlayerInteractWithEntityAfter has no options parameter.
world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
  expectValidPlayer(player);
  expectValidEntity(target);
});

// Spawn/load payloads stay plain: an earlier subscriber can remove the entity
// before a later subscriber receives the same event.
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  type EntityHasBrand =
    '__validMinecraftReferenceBrand' extends keyof typeof entity ? true : false;
  const _entityHasBrand: EntityHasBrand = false;
  void _entityHasBrand;
});

world.afterEvents.entityLoad.subscribe(({ entity }) => {
  type EntityHasBrand =
    '__validMinecraftReferenceBrand' extends keyof typeof entity ? true : false;
  const _entityHasBrand: EntityHasBrand = false;
  void _entityHasBrand;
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
