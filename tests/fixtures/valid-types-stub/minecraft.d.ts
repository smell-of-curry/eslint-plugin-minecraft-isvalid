/**
 * Minimal self-contained `@minecraft/server` stub for valid-types compile checks.
 */
declare module '@minecraft/server' {
  export type NoInfer<T> = T;
  export type Direction = number;
  export type EquipmentSlot = number;

  export interface Vector3 {
    x: number;
    y: number;
    z: number;
  }

  export interface VectorXZ {
    x: number;
    z: number;
  }

  export interface BlockRaycastOptions {}
  export interface EntityRaycastOptions {}
  export interface EntityQueryOptions {}
  export interface SpawnEntityOptions {}
  export interface BlockEventOptions {}
  export interface EntityEventOptions {
    entities?: Entity[];
    entityTypes?: string[];
  }
  export interface EntityHurtAfterEventOptions {}
  export interface EntityHurtBeforeEventOptions {}
  export interface EntityHealEventOptions {}
  export interface EntityItemDropEventOptions {}
  export interface EntityItemPickupEventOptions {}
  export interface EntityDataDrivenTriggerEventOptions {}
  export interface EntitySneakingChangedEventOptions {}
  export interface BlockContainerAccessEventOptions {}
  export interface EntityContainerAccessEventOptions {}
  export interface InputEventOptions {}
  export interface PlayerBreakingBlockEventOptions {}
  export interface HotbarEventOptions {}
  export interface InventoryItemEventOptions {}
  export interface PlayerSwingEventOptions {}
  export interface ScriptEventMessageFilterOptions {}
  export interface CustomComponentParameters {}
  export interface EntityDamageSource {}

  export type EntityIdentifierType<T> = string;
  export type EntityComponentReturnType<T extends string> =
    T extends 'inventory' ? EntityInventoryComponent : EntityComponent;
  export type BlockComponentReturnType<T extends string> = T extends 'inventory'
    ? BlockInventoryComponent
    : BlockComponent;
  export type ItemComponentReturnType<T extends string> = T extends 'potion'
    ? ItemPotionComponent
    : ItemComponent;

  export class Component {
    readonly isValid: boolean;
  }

  export class BlockComponent extends Component {}

  export class EntityComponent extends BlockComponent {}

  export class ItemComponent extends Component {}

  export class ItemPotionComponent extends ItemComponent {
    readonly potionEffectType: { id: string };
  }

  export class BlockInventoryComponent extends BlockComponent {
    readonly container?: Container;
  }

  export class EntityInventoryComponent extends EntityComponent {
    readonly container: Container;
  }

  export class EntityEnderInventoryComponent extends EntityComponent {
    readonly container: Container;
  }

  export class ItemInventoryComponent extends ItemComponent {
    readonly container: Container;
  }

  export class Block {
    readonly isValid: boolean;
    setType(typeId: string): void;
    getComponent<T extends string>(
      componentId: T
    ): BlockComponentReturnType<T> | undefined;
    above(steps?: number): Block | undefined;
    below(steps?: number): Block | undefined;
    north(steps?: number): Block | undefined;
    south(steps?: number): Block | undefined;
    east(steps?: number): Block | undefined;
    west(steps?: number): Block | undefined;
    offset(offset: Vector3): Block | undefined;
  }

  export class BlockPermutation {
    readonly type: string;
  }

  export class Entity {
    readonly isValid: boolean;
    kill(): void;
    getComponent<T extends string>(
      componentId: T
    ): EntityComponentReturnType<T> | undefined;
  }

  export class Player extends Entity {
    sendMessage(message: string): void;
  }

  export class ItemStack {
    readonly typeId: string;
    getComponent<T extends string>(
      componentId: T
    ): ItemComponentReturnType<T> | undefined;
  }

  export class Container {
    readonly isValid: boolean;
    getSlot(slot: number): ContainerSlot;
    getItem(slot: number): ItemStack | undefined;
  }

  export class ContainerSlot {
    readonly isValid: boolean;
    getItem(): ItemStack | undefined;
  }

  export class Dimension {
    getBlock(location: Vector3): Block | undefined;
    getTopmostBlock(
      locationXZ: VectorXZ,
      minHeight?: number
    ): Block | undefined;
    getBlockAbove(
      location: Vector3,
      options?: BlockRaycastOptions
    ): Block | undefined;
    getBlockBelow(
      location: Vector3,
      options?: BlockRaycastOptions
    ): Block | undefined;
    getBlockFromRay(
      location: Vector3,
      direction: Vector3,
      options?: BlockRaycastOptions
    ): { block: Block; face: Direction; faceLocation: Vector3 } | undefined;
    getEntitiesFromRay(
      location: Vector3,
      direction: Vector3,
      options?: EntityRaycastOptions
    ): { distance: number; entity: Entity }[];
    spawnEntity<T = never>(
      identifier: EntityIdentifierType<NoInfer<T>>,
      location: Vector3,
      options?: SpawnEntityOptions
    ): Entity;
    spawnItem(itemStack: ItemStack, location: Vector3): Entity;
  }

  export class BlockEvent {
    readonly block: Block;
    readonly dimension: Dimension;
  }

  export class BlockComponentPlayerInteractEvent extends BlockEvent {
    readonly face: Direction;
  }

  export class BlockComponentTickEvent extends BlockEvent {}

  export class ItemComponentUseOnEvent {
    readonly block: Block;
    readonly source: Entity;
  }

  export interface BlockCustomComponent {
    onPlayerInteract?: (
      arg0: BlockComponentPlayerInteractEvent,
      arg1: CustomComponentParameters
    ) => void;
    onTick?: (
      arg0: BlockComponentTickEvent,
      arg1: CustomComponentParameters
    ) => void;
  }

  export interface ItemCustomComponent {
    onUseOn?: (
      arg0: ItemComponentUseOnEvent,
      arg1: CustomComponentParameters
    ) => void;
  }

  export class BlockComponentRegistry {
    registerCustomComponent(
      name: string,
      customComponent: BlockCustomComponent
    ): void;
  }

  export class ItemComponentRegistry {
    registerCustomComponent(
      name: string,
      itemCustomComponent: ItemCustomComponent
    ): void;
  }

  export class ChatSendAfterEvent {
    readonly message: string;
    readonly sender: Player;
    readonly targets?: Player[];
  }

  export class ProjectileHitEntityAfterEvent {
    readonly projectile: Entity;
    getEntityHit(): { entity?: Entity };
  }

  export class PlayerSwingStartAfterEvent {
    readonly player: Player;
  }

  export class EntityHitEntityAfterEvent {
    readonly damagingEntity: Entity;
    readonly hitEntity: Entity;
  }

  export class EntityHurtBeforeEvent {
    cancel: boolean;
    damage: number;
    readonly damageSource: EntityDamageSource;
    readonly hurtEntity: Entity;
  }

  export class EntitySpawnAfterEvent {
    entity: Entity;
  }

  export class EntityLoadAfterEvent {
    entity: Entity;
  }

  export class PlayerInteractWithEntityAfterEvent {
    readonly beforeItemStack?: ItemStack;
    readonly itemStack?: ItemStack;
    readonly player: Player;
    readonly target: Entity;
  }

  export class StartupEvent {
    readonly blockComponentRegistry: BlockComponentRegistry;
    readonly itemComponentRegistry: ItemComponentRegistry;
  }

  export class ChatSendAfterEventSignal {
    subscribe(
      callback: (arg0: ChatSendAfterEvent) => void
    ): (arg0: ChatSendAfterEvent) => void;
    unsubscribe(callback: (arg0: ChatSendAfterEvent) => void): void;
  }

  export class ProjectileHitEntityAfterEventSignal {
    subscribe(
      callback: (arg0: ProjectileHitEntityAfterEvent) => void
    ): (arg0: ProjectileHitEntityAfterEvent) => void;
    unsubscribe(callback: (arg0: ProjectileHitEntityAfterEvent) => void): void;
  }

  export class PlayerSwingStartAfterEventSignal {
    subscribe(
      callback: (arg0: PlayerSwingStartAfterEvent) => void,
      options?: PlayerSwingEventOptions
    ): (arg0: PlayerSwingStartAfterEvent) => void;
    unsubscribe(callback: (arg0: PlayerSwingStartAfterEvent) => void): void;
  }

  export class EntityHitEntityAfterEventSignal {
    subscribe(
      callback: (arg0: EntityHitEntityAfterEvent) => void,
      options?: EntityEventOptions
    ): (arg0: EntityHitEntityAfterEvent) => void;
    unsubscribe(callback: (arg0: EntityHitEntityAfterEvent) => void): void;
  }

  export class EntityHurtBeforeEventSignal {
    subscribe(
      callback: (arg0: EntityHurtBeforeEvent) => void,
      options?: EntityHurtBeforeEventOptions
    ): (arg0: EntityHurtBeforeEvent) => void;
    unsubscribe(callback: (arg0: EntityHurtBeforeEvent) => void): void;
  }

  export class EntitySpawnAfterEventSignal {
    subscribe(
      callback: (arg0: EntitySpawnAfterEvent) => void
    ): (arg0: EntitySpawnAfterEvent) => void;
    unsubscribe(callback: (arg0: EntitySpawnAfterEvent) => void): void;
  }

  export class EntityLoadAfterEventSignal {
    subscribe(
      callback: (arg0: EntityLoadAfterEvent) => void
    ): (arg0: EntityLoadAfterEvent) => void;
    unsubscribe(callback: (arg0: EntityLoadAfterEvent) => void): void;
  }

  export class PlayerInteractWithEntityAfterEventSignal {
    subscribe(
      callback: (arg0: PlayerInteractWithEntityAfterEvent) => void
    ): (arg0: PlayerInteractWithEntityAfterEvent) => void;
    unsubscribe(
      callback: (arg0: PlayerInteractWithEntityAfterEvent) => void
    ): void;
  }

  export class StartupBeforeEventSignal {
    subscribe(
      callback: (arg0: StartupEvent) => void
    ): (arg0: StartupEvent) => void;
    unsubscribe(callback: (arg0: StartupEvent) => void): void;
  }

  export interface WorldAfterEvents {
    readonly chatSend: ChatSendAfterEventSignal;
    readonly playerPlaceBlock: PlayerPlaceBlockAfterEventSignal;
    readonly entityHitEntity: EntityHitEntityAfterEventSignal;
    readonly entityLoad: EntityLoadAfterEventSignal;
    readonly entitySpawn: EntitySpawnAfterEventSignal;
    readonly playerInteractWithEntity: PlayerInteractWithEntityAfterEventSignal;
    readonly projectileHitEntity: ProjectileHitEntityAfterEventSignal;
    readonly playerSwingStart: PlayerSwingStartAfterEventSignal;
    readonly playerGameModeChange: PlayerGameModeChangeAfterEventSignal;
    readonly playerInventoryItemChange: PlayerInventoryItemChangeAfterEventSignal;
  }

  export interface WorldBeforeEvents {
    readonly entityHurt: EntityHurtBeforeEventSignal;
    readonly playerBreakBlock: PlayerBreakBlockBeforeEventSignal;
    readonly playerGameModeChange: PlayerGameModeChangeBeforeEventSignal;
  }

  export interface SystemBeforeEvents {
    readonly startup: StartupBeforeEventSignal;
  }

  export class World {
    readonly afterEvents: WorldAfterEvents;
    readonly beforeEvents: WorldBeforeEvents;
  }

  export class System {
    readonly beforeEvents: SystemBeforeEvents;
  }

  export const world: World;
  export const system: System;

  // Shell exports referenced only by valid-types.d.ts overload signatures.
  export class BlockContainerClosedAfterEvent {}
  export class BlockContainerOpenedAfterEvent {}
  export class BlockExplodeAfterEvent {}
  export class ButtonPushAfterEvent {}
  export class ChatSendBeforeEvent {}
  export class DataDrivenEntityTriggerAfterEvent {}
  export class EffectAddAfterEvent {}
  export class EffectAddBeforeEvent {}
  export class EntityContainerClosedAfterEvent {}
  export class EntityContainerOpenedAfterEvent {}
  export class EntityDieAfterEvent {}
  export class EntityHealAfterEvent {}
  export class EntityHealBeforeEvent {}
  export class EntityHealthChangedAfterEvent {}
  export class EntityHitBlockAfterEvent {}
  // EntityHitEntityAfterEvent / EntityHurtBeforeEvent / EntityLoadAfterEvent /
  // EntitySpawnAfterEvent are defined above with payload fields for fixtures.
  export class EntityHurtAfterEvent {}
  export class EntityItemDropAfterEvent {}
  export class EntityItemPickupAfterEvent {}
  export class EntityItemPickupBeforeEvent {}
  export class EntityRemoveBeforeEvent {}
  export class EntityStartSneakingAfterEvent {}
  export class EntityUpgradeAfterEvent {}
  export class ExplosionAfterEvent {
    getImpactedBlocks(): Block[];
  }
  export class ExplosionBeforeEvent extends ExplosionAfterEvent {}
  export class ItemCompleteUseAfterEvent {}
  export class ItemReleaseUseAfterEvent {}
  export class ItemStartUseAfterEvent {}
  export class ItemStartUseOnAfterEvent {}
  export class ItemStopUseAfterEvent {}
  export class ItemStopUseOnAfterEvent {}
  export class ItemUseAfterEvent {}
  export class ItemUseBeforeEvent {}
  export class LeverActionAfterEvent {}
  export class MessageReceiveAfterEvent {}
  export class PistonActivateAfterEvent {}
  export class PlayerBreakBlockAfterEvent {
    readonly block: Block;
    readonly player: Player;
  }
  export class PlayerBreakBlockBeforeEvent {
    readonly block: Block;
    readonly player: Player;
    cancel: boolean;
  }
  export class PlayerBreakBlockBeforeEventSignal {
    subscribe(
      callback: (arg0: PlayerBreakBlockBeforeEvent) => void
    ): (arg0: PlayerBreakBlockBeforeEvent) => void;
    unsubscribe(callback: (arg0: PlayerBreakBlockBeforeEvent) => void): void;
  }
  export class PlayerButtonInputAfterEvent {}
  export class PlayerCancelBreakingBlockAfterEvent {}
  export class PlayerDimensionChangeAfterEvent {}
  export class PlayerEmoteAfterEvent {}
  export class PlayerGameModeChangeAfterEvent {
    readonly player: Player;
  }
  export class PlayerGameModeChangeBeforeEvent {
    readonly player: Player;
  }
  export class PlayerGameModeChangeAfterEventSignal {
    subscribe(
      callback: (arg0: PlayerGameModeChangeAfterEvent) => void
    ): (arg0: PlayerGameModeChangeAfterEvent) => void;
    unsubscribe(callback: (arg0: PlayerGameModeChangeAfterEvent) => void): void;
  }
  export class PlayerGameModeChangeBeforeEventSignal {
    subscribe(
      callback: (arg0: PlayerGameModeChangeBeforeEvent) => void
    ): (arg0: PlayerGameModeChangeBeforeEvent) => void;
    unsubscribe(
      callback: (arg0: PlayerGameModeChangeBeforeEvent) => void
    ): void;
  }
  export class PlayerHotbarSelectedSlotChangeAfterEvent {}
  export class PlayerInputModeChangeAfterEvent {}
  export class PlayerInputPermissionCategoryChangeAfterEvent {}
  export class PlayerInteractWithBlockAfterEvent {}
  export class PlayerInteractWithBlockBeforeEvent {}
  // PlayerInteractWithEntityAfterEvent defined above with payload fields.
  export class PlayerInteractWithEntityBeforeEvent {}
  export class PlayerInventoryItemChangeAfterEvent {
    readonly player: Player;
  }
  export class PlayerInventoryItemChangeAfterEventSignal {
    subscribe(
      callback: (arg0: PlayerInventoryItemChangeAfterEvent) => void,
      options?: InventoryItemEventOptions
    ): (arg0: PlayerInventoryItemChangeAfterEvent) => void;
    unsubscribe(
      callback: (arg0: PlayerInventoryItemChangeAfterEvent) => void
    ): void;
  }
  export class PlayerLeaveBeforeEvent {}
  export class PlayerPlaceBlockAfterEvent {
    readonly block: Block;
    readonly player: Player;
  }
  export class PlayerPlaceBlockAfterEventSignal {
    subscribe(
      callback: (arg0: PlayerPlaceBlockAfterEvent) => void
    ): (arg0: PlayerPlaceBlockAfterEvent) => void;
    unsubscribe(callback: (arg0: PlayerPlaceBlockAfterEvent) => void): void;
  }
  export class PlayerPlaceBlockBeforeEvent {}
  export class PlayerSpawnAfterEvent {}
  export class PlayerStartBreakingBlockAfterEvent {}
  export class PlayerUseNameTagAfterEvent {}
  export class PressurePlatePopAfterEvent {}
  export class PressurePlatePushAfterEvent {}
  export class ProjectileHitBlockAfterEvent {
    getBlockHit(): { block: Block; face: Direction; faceLocation: Vector3 };
  }
  export class ScriptEventCommandMessageAfterEvent {}
  export class TargetBlockHitAfterEvent {}
  export class TripWireTripAfterEvent {}
}
