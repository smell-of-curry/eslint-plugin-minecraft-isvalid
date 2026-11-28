/**
 * Self-contained stub of `@minecraft/server` for type-aware rule tests.
 *
 * It mirrors the real module's brand convention (`ValidPlayer`, etc.) and the
 * subset of the API surface the tests exercise, so the rules can run with full
 * type information without depending on the real (beta) package.
 */
declare module '@minecraft/server' {
  export type ValidMinecraftReference<T> = T & {
    readonly __validMinecraftReferenceBrand?: true;
  };
  export type ValidEntityInventoryComponent =
    ValidMinecraftReference<EntityInventoryComponent> & {
      readonly container: ValidContainer;
    };

  export type ValidCallbackValue<T> = T extends EntityInventoryComponent
    ? ValidEntityInventoryComponent
    : T extends EntityComponent
      ? ValidMinecraftReference<T>
      : T extends ItemComponent
        ? ValidMinecraftReference<T>
        : T extends Container
          ? ValidContainer
          : T extends ContainerSlot
            ? ValidContainerSlot
            : T extends Entity
              ? ValidEntity
              : T;

  /** Plain TS enum — enum member reads are pure JS and privilege-free. */
  export enum PlayerPermissionLevel {
    Visitor = 0,
    Member = 1,
    Operator = 2,
  }

  /** Plain data interface — property reads never touch native getters. */
  export interface Vector3 {
    x: number;
    y: number;
    z: number;
  }

  export class Entity {
    readonly id: string;
    readonly typeId: string;
    readonly isValid: boolean;
    readonly location: Vector3;
    /**
     * @remarks
     * Given name of the entity.
     *
     * This property can't be edited in restricted-execution mode.
     */
    nameTag: string;
    readonly dimension: Dimension;
    /**
     * @remarks
     * Kills this entity. The entity will drop loot as normal.
     *
     * This function can't be called in restricted-execution mode.
     */
    kill(): void;
    /**
     * @remarks
     * Removes the entity.
     *
     * This function can't be called in read-only mode.
     */
    remove(): void;
    getComponent<T extends string>(
      componentId: T
    ): ValidCallbackValue<EntityComponentReturnType<T>> | undefined;
    getBlockFromViewDirection(options?: { maxDistance?: number }):
      | {
          block: ValidBlock;
          face: string;
          faceLocation: { x: number; y: number; z: number };
        }
      | undefined;
  }

  export class ScreenDisplay {
    readonly isValid: boolean;
    setActionBar(text: string): void;
    setTitle(text: string): void;
  }

  export type ValidScreenDisplay = ValidMinecraftReference<ScreenDisplay>;

  export class Player extends Entity {
    readonly name: string;
    readonly onScreenDisplay: ValidScreenDisplay;
    sendMessage(message: string): void;
  }

  export class SimulatedPlayer extends Player {}

  export class Component {
    readonly isValid: boolean;
    readonly typeId: string;
  }

  export class EntityComponent extends Component {}

  export class EntityInventoryComponent extends EntityComponent {
    readonly container: ValidContainer;
  }

  export class EntityRideableComponent extends EntityComponent {
    addRider(entity: Entity): void;
  }

  export type EntityComponentReturnType<T extends string> =
    T extends 'inventory'
      ? EntityInventoryComponent
      : T extends 'rideable'
        ? EntityRideableComponent
        : EntityComponent;

  export class Container {
    readonly isValid: boolean;
    readonly size: number;
    getItem(slot: number): ItemStack | undefined;
    getSlot(slot: number): ValidContainerSlot;
  }

  export class ContainerSlot {
    readonly isValid: boolean;
    readonly typeId: string;
    readonly amount: number;
    getItem(): ItemStack | undefined;
  }

  export class ItemComponent extends Component {}

  export class ItemPotionComponent extends ItemComponent {
    readonly potionEffectType: { id: string };
  }

  export class ItemEnchantableComponent extends ItemComponent {
    addEnchantment(enchantment: { type: { id: string }; level: number }): void;
    getEnchantments(): { type: { id: string }; level: number }[];
  }

  export type ItemComponentReturnType<T extends string> = T extends
    | 'potion'
    | 'minecraft:potion'
    ? ItemPotionComponent
    : T extends 'enchantable' | 'minecraft:enchantable'
      ? ItemEnchantableComponent
      : ItemComponent;

  export class ItemStack {
    readonly typeId: string;
    amount: number;
    getComponent<T extends string>(
      componentId: T
    ): ValidCallbackValue<ItemComponentReturnType<T>> | undefined;
  }

  export class Block {
    readonly isValid: boolean;
    readonly typeId: string;
    readonly location: Vector3;
    readonly dimension: Dimension;
    /**
     * @remarks
     * Sets the block type.
     *
     * @throws
     * {@link LocationInUnloadedChunkError}
     */
    setType(typeId: string): void;
  }

  /**
   * Thrown when the chunk for a provided location is not loaded.
   */
  export class LocationInUnloadedChunkError extends Error {
    private constructor();
  }

  export class Dimension {
    // Intentionally unbranded (matches valid-types.d.ts): query results are
    // stored past the tick / invalidated by mid-loop removals.
    getEntities(): Entity[];
    /**
     * @remarks
     * Returns a block at the given location, or undefined.
     *
     * @throws
     * {@link LocationInUnloadedChunkError}
     */
    getBlock(location: Vector3): ValidBlock | undefined;
    getPlayers(): ValidPlayer[];
    /**
     * Returns true if the chunk at the given location is loaded
     * (and valid for use with scripting).
     *
     * @param location
     * Location to check if the chunk is loaded.
     */
    isChunkLoaded(location: Vector3): boolean;
    /**
     * @remarks
     * Sets a block in the world using a BlockType.
     *
     * This function can't be called in restricted-execution mode.
     *
     * @throws
     * {@link LocationInUnloadedChunkError}
     */
    setBlockType(location: Vector3, blockType: string): void;
    /**
     * @remarks
     * Creates a new entity (e.g., a mob) at the specified location.
     *
     * This function can't be called in restricted-execution mode.
     *
     * @throws
     * {@link LocationInUnloadedChunkError}
     */
    spawnEntity(identifier: string, location: Vector3): Entity;
    /**
     * @remarks
     * Spawns a particle at the given location.
     *
     * @throws
     * {@link LocationInUnloadedChunkError}
     */
    spawnParticle(effectName: string, location: Vector3): void;
  }

  export type ValidEntity = ValidMinecraftReference<Entity>;
  export type ValidPlayer = ValidMinecraftReference<Player>;
  export type ValidBlock = ValidMinecraftReference<Block>;
  export type ValidContainer = ValidMinecraftReference<Container>;
  export type ValidContainerSlot = ValidMinecraftReference<ContainerSlot>;
  export type ValidEntityInventoryComponent =
    ValidMinecraftReference<EntityInventoryComponent>;

  /**
   * Mirrors shipped valid-types: entity-subject after-events carry PLAIN
   * payloads (the entity may already be removed at after-event dispatch).
   */
  export interface EntityHurtAfterEvent {
    readonly hurtEntity: Entity;
    readonly damage: number;
  }

  export interface EntityHurtAfterEventSignal {
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(callback: (event: EntityHurtAfterEvent) => void): void;
  }

  export interface EntitySpawnAfterEvent {
    readonly entity: Entity;
  }

  export interface EntitySpawnAfterEventSignal {
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(callback: (event: EntitySpawnAfterEvent) => void): void;
  }

  export interface EntityLoadAfterEvent {
    readonly entity: Entity;
  }

  export interface EntityLoadAfterEventSignal {
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(callback: (event: EntityLoadAfterEvent) => void): void;
  }

  /**
   * Mirrors shipped valid-types: unbranded event fields + subscribe overload
   * that brands via ValidEventCallback (first overload stays plain Player).
   */
  export type ValidEventCallback<TEvent> = (arg0: {
    [K in keyof TEvent]: TEvent[K] extends Player
      ? ValidPlayer
      : TEvent[K] extends Entity
        ? ValidEntity
        : TEvent[K];
  }) => void;

  export interface PlayerSpawnAfterEvent {
    readonly player: Player;
    readonly initialSpawn: boolean;
  }

  export interface PlayerSpawnAfterEventSignal {
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(callback: (event: PlayerSpawnAfterEvent) => void): void;
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(
      callback: ValidEventCallback<PlayerSpawnAfterEvent>
    ): ValidEventCallback<PlayerSpawnAfterEvent>;
  }

  export interface EntityHitEntityAfterEvent {
    readonly damagingEntity: Entity;
    readonly hitEntity: Entity;
  }

  /**
   * Mechanics-only branding: the SHIPPED valid-types no longer brands
   * entityHitEntity (entity-subject after-event), but the rule tests need a
   * branded-Entity event payload to exercise branded-capture and
   * instanceof-narrowing mechanics.
   */
  export interface EntityHitEntityAfterEventSignal {
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(callback: (event: EntityHitEntityAfterEvent) => void): void;
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(
      callback: ValidEventCallback<EntityHitEntityAfterEvent>,
      options?: { entityTypes?: string[] }
    ): ValidEventCallback<EntityHitEntityAfterEvent>;
  }

  export interface WorldLoadAfterEvent {}

  export interface WorldLoadAfterEventSignal {
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(callback: (event: WorldLoadAfterEvent) => void): void;
  }

  export interface ItemUseBeforeEvent {
    cancel: boolean;
    readonly itemStack: ItemStack;
    readonly source: Player;
  }

  export interface ItemUseBeforeEventSignal {
    /**
     * @remarks
     * Adds a callback that will be called before an item is used.
     *
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     *
     * @param callback
     * This closure is called with restricted-execution privilege.
     */
    subscribe(
      callback: (event: ItemUseBeforeEvent) => void
    ): (event: ItemUseBeforeEvent) => void;
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     *
     * @param callback
     * This closure is called with restricted-execution privilege.
     */
    unsubscribe(callback: (event: ItemUseBeforeEvent) => void): void;
  }

  export interface EntityRemoveBeforeEvent {
    readonly removedEntity: Entity;
  }

  export interface EntityRemoveBeforeEventSignal {
    /**
     * @remarks
     * Will call your function every time an entity is being removed.
     *
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     *
     * @param callback
     * This closure is called with restricted-execution privilege.
     */
    subscribe(
      callback: (event: EntityRemoveBeforeEvent) => void
    ): (event: EntityRemoveBeforeEvent) => void;
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     *
     * @param callback
     * This closure is called with restricted-execution privilege.
     */
    unsubscribe(callback: (event: EntityRemoveBeforeEvent) => void): void;
  }

  /**
   * Block on an event payload stays plain. The player stays branded.
   * Mirrors shipped ValidEventPayload.
   */
  export interface PlayerBreakBlockBeforeEvent {
    readonly block: Block;
    readonly player: Player;
    cancel: boolean;
  }

  export interface PlayerBreakBlockBeforeEventSignal {
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     */
    subscribe(
      callback: ValidEventCallback<PlayerBreakBlockBeforeEvent>
    ): ValidEventCallback<PlayerBreakBlockBeforeEvent>;
  }

  export interface WorldBeforeEvents {
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly playerBreakBlock: PlayerBreakBlockBeforeEventSignal;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly itemUse: ItemUseBeforeEventSignal;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly entityRemove: EntityRemoveBeforeEventSignal;
  }

  export interface WorldAfterEvents {
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly entityHurt: EntityHurtAfterEventSignal;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly entityHitEntity: EntityHitEntityAfterEventSignal;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly entityLoad: EntityLoadAfterEventSignal;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly entitySpawn: EntitySpawnAfterEventSignal;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly playerSpawn: PlayerSpawnAfterEventSignal;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly worldLoad: WorldLoadAfterEventSignal;
  }

  export class BlockComponentRegistry {
    /**
     * @remarks
     * This function can be called in early-execution mode.
     */
    registerCustomComponent(name: string, customComponent: object): void;
  }

  export class StartupEvent {
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly blockComponentRegistry: BlockComponentRegistry;
  }

  export class StartupBeforeEventSignal {
    /**
     * @remarks
     * This function can't be called in restricted-execution mode.
     *
     * This function can be called in early-execution mode.
     *
     * @param callback
     * This closure is called with early-execution privilege.
     */
    subscribe(
      callback: (event: StartupEvent) => void
    ): (event: StartupEvent) => void;
  }

  export class SystemBeforeEvents {
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly startup: StartupBeforeEventSignal;
  }

  export class World {
    /** Unmarked native class getter — NOT readable in early execution. */
    readonly isHardcore: boolean;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly afterEvents: WorldAfterEvents;
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly beforeEvents: WorldBeforeEvents;
    getAllPlayers(): ValidPlayer[];
    // Intentionally unbranded (matches valid-types.d.ts).
    getEntity(id: string): Entity | undefined;
    /**
     * @remarks
     * Returns a dimension object.
     */
    getDimension(dimensionId: string): Dimension;
  }

  export class System {
    /**
     * @remarks
     * This property can be read in early-execution mode.
     */
    readonly beforeEvents: SystemBeforeEvents;
    /**
     * @remarks
     * This function can be called in early-execution mode.
     */
    run(callback: () => void): number;
    /**
     * @remarks
     * This function can be called in early-execution mode.
     */
    runTimeout(callback: () => void, tickDelay?: number): number;
    /**
     * @remarks
     * This function can be called in early-execution mode.
     */
    waitTicks(ticks: number): Promise<void>;
  }

  export const world: World;
  export const system: System;

  /** Type-guard helper used to test predicate-narrowing support. */
  export function isValidEntity(entity: Entity): entity is ValidEntity;
}
