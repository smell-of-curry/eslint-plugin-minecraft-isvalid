/**
 * Ambient `@minecraft/server` augmentation that brands references returned by
 * known-safe APIs as "already validated" (e.g. `ValidPlayer`), and exposes the
 * `Valid*` helper types the ESLint rules rely on.
 *
 * Consumers activate it with a triple-slash directive in any project file:
 *
 * ```ts
 * /// <reference types="eslint-plugin-minecraft-isvalid/valid-types" />
 * ```
 *
 * The structural brand (`__validMinecraftReferenceBrand`) must stay in sync
 * with `VALID_REFERENCE_BRAND` in the plugin source.
 */
import type * as Minecraft from '@minecraft/server';

declare module '@minecraft/server' {
  // --- Valid Type Reference Helpers --

  export type ValidMinecraftReference<T> = T & {
    readonly __validMinecraftReferenceBrand?: true;
  };
  export type ValidCallbackArgs<TArgs extends readonly unknown[]> = {
    [K in keyof TArgs]: ValidCallbackValue<TArgs[K]>;
  };
  export type ValidCallbackHandler<T> = T extends (
    ...args: infer TArgs
  ) => infer TResult
    ? (...args: ValidCallbackArgs<TArgs>) => TResult
    : T;
  export type ValidCallbackHandlers<T> = {
    [K in keyof T]: ValidCallbackHandler<T[K]>;
  };

  export type ValidBlock = ValidMinecraftReference<Block>;
  export type ValidBlockComponent = ValidMinecraftReference<BlockComponent>;
  export type ValidBlockPermutation = ValidMinecraftReference<BlockPermutation>;
  export type ValidCamera = ValidMinecraftReference<Camera>;
  export type ValidContainer = ValidMinecraftReference<Container>;
  export type ValidContainerSlot = ValidMinecraftReference<ContainerSlot>;
  export type ValidDimension = ValidMinecraftReference<Dimension>;
  export type ValidEntity = ValidMinecraftReference<Entity>;
  export type ValidEntityComponent = ValidMinecraftReference<EntityComponent>;
  export type ValidEntityInventoryComponent =
    ValidMinecraftReference<EntityInventoryComponent>;
  export type ValidInventoryComponent = ValidEntityInventoryComponent;
  export type ValidItemStack = ValidMinecraftReference<ItemStack>;
  export type ValidPlayer = ValidMinecraftReference<Player>;
  export type ValidScreenDisplay = ValidMinecraftReference<ScreenDisplay>;
  export type ValidSimulatedPlayer = ValidPlayer;
  export type ValidEventCallback<TEvent> = (
    arg0: ValidCallbackValue<TEvent>
  ) => void;
  export type ValidBlockCustomComponent =
    ValidCallbackHandlers<Minecraft.BlockCustomComponent>;
  export type ValidItemCustomComponent =
    ValidCallbackHandlers<Minecraft.ItemCustomComponent>;
  export type ValidCallbackValue<T> = T extends Player
    ? ValidPlayer
    : T extends EntityInventoryComponent
      ? ValidEntityInventoryComponent
      : T extends EntityComponent
        ? ValidMinecraftReference<T>
        : T extends BlockComponent
          ? ValidMinecraftReference<T>
          : T extends BlockPermutation
            ? ValidMinecraftReference<T>
            : T extends Block
              ? ValidBlock
              : T extends Container
                ? ValidContainer
                : T extends ContainerSlot
                  ? ValidContainerSlot
                  : T extends Dimension
                    ? ValidDimension
                    : T extends ItemStack
                      ? ValidItemStack
                      : T extends Entity
                        ? ValidEntity
                        : T extends (...args: any[]) => any
                          ? T
                          : T extends readonly (infer U)[]
                            ? readonly ValidCallbackValue<U>[]
                            : T extends Array<infer U>
                              ? ValidCallbackValue<U>[]
                              : T extends object
                                ? T & {
                                    [K in keyof T]: ValidCallbackValue<T[K]>;
                                  }
                                : T;
  interface World {
    getAllPlayers(): ValidPlayer[];
    getPlayers(options?: Minecraft.EntityQueryOptions): ValidPlayer[];
    getEntity(id: string): ValidEntity | undefined;
  }
  interface Entity {
    getComponent<T extends string>(
      componentId: T
    ): ValidCallbackValue<Minecraft.EntityComponentReturnType<T>> | undefined;
    getBlockFromViewDirection(options?: Minecraft.BlockRaycastOptions):
      | {
          block: ValidBlock;
          face: Minecraft.Direction;
          faceLocation: Minecraft.Vector3;
        }
      | undefined;
    getEntitiesFromViewDirection(
      options?: Minecraft.EntityRaycastOptions
    ): { distance: number; entity: ValidEntity }[];
  }
  interface Dimension {
    getBlock(location: Minecraft.Vector3): ValidBlock | undefined;
    getEntities(options?: Minecraft.EntityQueryOptions): ValidEntity[];
    getEntitiesAtBlockLocation(location: Minecraft.Vector3): ValidEntity[];
    getPlayers(options?: Minecraft.EntityQueryOptions): ValidPlayer[];
  }
  interface Block {
    getComponent<T extends string>(
      componentId: T
    ): ValidCallbackValue<Minecraft.BlockComponentReturnType<T>> | undefined;
    above(steps?: number): ValidBlock | undefined;
    below(steps?: number): ValidBlock | undefined;
    north(steps?: number): ValidBlock | undefined;
    south(steps?: number): ValidBlock | undefined;
    east(steps?: number): ValidBlock | undefined;
    west(steps?: number): ValidBlock | undefined;
  }
  interface Container {
    getSlot(slot: number): ValidContainerSlot;
  }
  interface EntityEquippableComponent {
    getEquipmentSlot(
      equipmentSlot: Minecraft.EquipmentSlot
    ): ValidContainerSlot;
  }

  interface DataDrivenEntityTriggerAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.DataDrivenEntityTriggerAfterEvent>,
      options?: Minecraft.EntityDataDrivenTriggerEventOptions
    ): ValidEventCallback<Minecraft.DataDrivenEntityTriggerAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.DataDrivenEntityTriggerAfterEvent>
    ): void;
  }
  interface EffectAddAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EffectAddAfterEvent>
    ): ValidEventCallback<Minecraft.EffectAddAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EffectAddAfterEvent>
    ): void;
  }
  interface EffectAddBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EffectAddBeforeEvent>
    ): ValidEventCallback<Minecraft.EffectAddBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EffectAddBeforeEvent>
    ): void;
  }
  interface EntityDieAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityDieAfterEvent>,
      options?: Minecraft.EntityEventOptions
    ): ValidEventCallback<Minecraft.EntityDieAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityDieAfterEvent>
    ): void;
  }
  interface EntityHealAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityHealAfterEvent>
    ): ValidEventCallback<Minecraft.EntityHealAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityHealAfterEvent>
    ): void;
  }
  interface EntityHealBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityHealBeforeEvent>
    ): ValidEventCallback<Minecraft.EntityHealBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityHealBeforeEvent>
    ): void;
  }
  interface EntityHitBlockAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityHitBlockAfterEvent>
    ): ValidEventCallback<Minecraft.EntityHitBlockAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityHitBlockAfterEvent>
    ): void;
  }
  interface EntityHitEntityAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityHitEntityAfterEvent>
    ): ValidEventCallback<Minecraft.EntityHitEntityAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityHitEntityAfterEvent>
    ): void;
  }
  interface EntityHurtAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityHurtAfterEvent>,
      options?: Minecraft.EntityHurtAfterEventOptions
    ): ValidEventCallback<Minecraft.EntityHurtAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityHurtAfterEvent>
    ): void;
  }
  interface EntityHurtBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityHurtBeforeEvent>
    ): ValidEventCallback<Minecraft.EntityHurtBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityHurtBeforeEvent>
    ): void;
  }
  interface EntityItemDropAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityItemDropAfterEvent>
    ): ValidEventCallback<Minecraft.EntityItemDropAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityItemDropAfterEvent>
    ): void;
  }
  interface EntityItemPickupAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityItemPickupAfterEvent>
    ): ValidEventCallback<Minecraft.EntityItemPickupAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityItemPickupAfterEvent>
    ): void;
  }
  interface EntityItemPickupBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityItemPickupBeforeEvent>
    ): ValidEventCallback<Minecraft.EntityItemPickupBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityItemPickupBeforeEvent>
    ): void;
  }
  interface EntityLoadAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityLoadAfterEvent>
    ): ValidEventCallback<Minecraft.EntityLoadAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityLoadAfterEvent>
    ): void;
  }
  interface EntityRemoveBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntityRemoveBeforeEvent>
    ): ValidEventCallback<Minecraft.EntityRemoveBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntityRemoveBeforeEvent>
    ): void;
  }
  interface EntitySpawnAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.EntitySpawnAfterEvent>
    ): ValidEventCallback<Minecraft.EntitySpawnAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.EntitySpawnAfterEvent>
    ): void;
  }
  interface ItemUseAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.ItemUseAfterEvent>
    ): ValidEventCallback<Minecraft.ItemUseAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.ItemUseAfterEvent>
    ): void;
  }
  interface ItemUseBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.ItemUseBeforeEvent>
    ): ValidEventCallback<Minecraft.ItemUseBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.ItemUseBeforeEvent>
    ): void;
  }
  interface PlayerBreakBlockAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerBreakBlockAfterEvent>,
      options?: Minecraft.BlockEventOptions
    ): ValidEventCallback<Minecraft.PlayerBreakBlockAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerBreakBlockAfterEvent>
    ): void;
  }
  interface PlayerBreakBlockBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerBreakBlockBeforeEvent>
    ): ValidEventCallback<Minecraft.PlayerBreakBlockBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerBreakBlockBeforeEvent>
    ): void;
  }
  interface PlayerInteractWithBlockAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerInteractWithBlockAfterEvent>
    ): ValidEventCallback<Minecraft.PlayerInteractWithBlockAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerInteractWithBlockAfterEvent>
    ): void;
  }
  interface PlayerInteractWithBlockBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerInteractWithBlockBeforeEvent>
    ): ValidEventCallback<Minecraft.PlayerInteractWithBlockBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerInteractWithBlockBeforeEvent>
    ): void;
  }
  interface PlayerInteractWithEntityAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerInteractWithEntityAfterEvent>
    ): ValidEventCallback<Minecraft.PlayerInteractWithEntityAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerInteractWithEntityAfterEvent>
    ): void;
  }
  interface PlayerInteractWithEntityBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerInteractWithEntityBeforeEvent>
    ): ValidEventCallback<Minecraft.PlayerInteractWithEntityBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerInteractWithEntityBeforeEvent>
    ): void;
  }
  interface PlayerLeaveBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerLeaveBeforeEvent>
    ): ValidEventCallback<Minecraft.PlayerLeaveBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerLeaveBeforeEvent>
    ): void;
  }
  interface PlayerPlaceBlockAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerPlaceBlockAfterEvent>,
      options?: Minecraft.BlockEventOptions
    ): ValidEventCallback<Minecraft.PlayerPlaceBlockAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerPlaceBlockAfterEvent>
    ): void;
  }
  interface PlayerPlaceBlockBeforeEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerPlaceBlockBeforeEvent>
    ): ValidEventCallback<Minecraft.PlayerPlaceBlockBeforeEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerPlaceBlockBeforeEvent>
    ): void;
  }
  interface PlayerSpawnAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PlayerSpawnAfterEvent>
    ): ValidEventCallback<Minecraft.PlayerSpawnAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PlayerSpawnAfterEvent>
    ): void;
  }
  interface ScriptEventCommandMessageAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.ScriptEventCommandMessageAfterEvent>,
      options?: Minecraft.ScriptEventMessageFilterOptions
    ): ValidEventCallback<Minecraft.ScriptEventCommandMessageAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.ScriptEventCommandMessageAfterEvent>
    ): void;
  }

  interface PistonActivateAfterEventSignal {
    subscribe(
      callback: ValidEventCallback<Minecraft.PistonActivateAfterEvent>
    ): ValidEventCallback<Minecraft.PistonActivateAfterEvent>;
    unsubscribe(
      callback: ValidEventCallback<Minecraft.PistonActivateAfterEvent>
    ): void;
  }
}
