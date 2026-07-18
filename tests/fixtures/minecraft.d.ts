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

  export class Entity {
    readonly id: string;
    readonly typeId: string;
    readonly isValid: boolean;
    nameTag: string;
    readonly dimension: Dimension;
    kill(): void;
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
    readonly location: { x: number; y: number; z: number };
    setType(typeId: string): void;
  }

  export class Dimension {
    getEntities(): ValidEntity[];
    getBlock(location: {
      x: number;
      y: number;
      z: number;
    }): ValidBlock | undefined;
    getPlayers(): ValidPlayer[];
  }

  export type ValidEntity = ValidMinecraftReference<Entity>;
  export type ValidPlayer = ValidMinecraftReference<Player>;
  export type ValidBlock = ValidMinecraftReference<Block>;
  export type ValidContainer = ValidMinecraftReference<Container>;
  export type ValidContainerSlot = ValidMinecraftReference<ContainerSlot>;
  export type ValidEntityInventoryComponent =
    ValidMinecraftReference<EntityInventoryComponent>;

  export interface EntityHurtAfterEvent {
    readonly hurtEntity: ValidEntity;
    readonly damage: number;
  }

  export interface EntityHurtAfterEventSignal {
    subscribe(callback: (event: EntityHurtAfterEvent) => void): void;
  }

  export interface EntitySpawnAfterEvent {
    readonly entity: Entity;
  }

  export interface EntitySpawnAfterEventSignal {
    subscribe(callback: (event: EntitySpawnAfterEvent) => void): void;
  }

  export interface EntityLoadAfterEvent {
    readonly entity: Entity;
  }

  export interface EntityLoadAfterEventSignal {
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
    subscribe(callback: (event: PlayerSpawnAfterEvent) => void): void;
    subscribe(
      callback: ValidEventCallback<PlayerSpawnAfterEvent>
    ): ValidEventCallback<PlayerSpawnAfterEvent>;
  }

  export interface EntityHitEntityAfterEvent {
    readonly damagingEntity: Entity;
    readonly hitEntity: Entity;
  }

  export interface EntityHitEntityAfterEventSignal {
    subscribe(callback: (event: EntityHitEntityAfterEvent) => void): void;
    subscribe(
      callback: ValidEventCallback<EntityHitEntityAfterEvent>,
      options?: { entityTypes?: string[] }
    ): ValidEventCallback<EntityHitEntityAfterEvent>;
  }

  export interface WorldAfterEvents {
    readonly entityHurt: EntityHurtAfterEventSignal;
    readonly entityHitEntity: EntityHitEntityAfterEventSignal;
    readonly entityLoad: EntityLoadAfterEventSignal;
    readonly entitySpawn: EntitySpawnAfterEventSignal;
    readonly playerSpawn: PlayerSpawnAfterEventSignal;
  }

  export class World {
    readonly afterEvents: WorldAfterEvents;
    getAllPlayers(): ValidPlayer[];
    getEntity(id: string): ValidEntity | undefined;
  }

  export class System {
    run(callback: () => void): number;
    runTimeout(callback: () => void, tickDelay?: number): number;
    waitTicks(ticks: number): Promise<void>;
  }

  export const world: World;
  export const system: System;

  /** Type-guard helper used to test predicate-narrowing support. */
  export function isValidEntity(entity: Entity): entity is ValidEntity;
}
