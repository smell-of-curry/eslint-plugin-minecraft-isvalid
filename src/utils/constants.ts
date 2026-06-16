/**
 * The structural brand property used to mark a Minecraft reference type as
 * "already validated" (e.g. `ValidPlayer`). Rules detect this property on a
 * type to know that a reference is known-valid at a given point.
 *
 * This must stay in sync with the brand declared by the shipped
 * `valid-types.d.ts` augmentation (and any consumer that mirrors it).
 */
export const VALID_REFERENCE_BRAND = '__validMinecraftReferenceBrand';

/**
 * Array/iterator methods whose callbacks run synchronously and in-line. A
 * reference that only crosses into a nested function through one of these is
 * still considered to be in the same synchronous execution as its declaration.
 */
export const SYNC_CALLBACK_METHODS = new Set([
  'map',
  'filter',
  'find',
  'findIndex',
  'some',
  'every',
  'forEach',
  'reduce',
  'reduceRight',
  'flatMap',
  'sort',
  'entries',
  'values',
  'keys',
]);

/**
 * Default `@minecraft/server` type names that the rules track.
 *
 * Every entry here is a native handle that exposes an `isValid` member and can
 * be silently invalidated (the entity unloads, the block is replaced, the
 * component's owner dies, etc.). Reading almost any member of an invalidated
 * handle throws at runtime, which is exactly what these rules guard against.
 *
 * Tracking is **inheritance-aware**: the rules walk a value's base types, so a
 * single base entry transparently covers every subclass. That keeps this list
 * concise while staying exhaustive:
 *
 * - `Entity` also covers `Player` and `SimulatedPlayer`.
 * - `Component` also covers `BlockComponent`, `EntityComponent`, and every
 *   concrete component (e.g. `EntityInventoryComponent`,
 *   `EntityHealthComponent`, `BlockInventoryComponent`, …).
 *
 * The list is verified against the `@minecraft/server` typings: it includes
 * every exported class that declares an `isValid` member (excluding pure
 * iterators such as `BlockLocationIterator`). If a new handle type gains an
 * `isValid` member in a future API version, add it here.
 */
export const DEFAULT_TRACKED_TYPES = [
  'Block',
  'Camera',
  'Component',
  'Container',
  'ContainerSlot',
  'Effect',
  'Entity',
  'Player',
  'ScoreboardIdentity',
  'ScoreboardObjective',
  'ScreenDisplay',
  'SimulatedPlayer',
  'Structure',
  'Waypoint',
] as const;

/** Default modules that tracked types must originate from. */
export const DEFAULT_TRACKED_MODULES = ['@minecraft/server'] as const;

/**
 * Default properties that remain safe to read on a tracked reference even after
 * it has been invalidated, keyed by the (base) type that owns them.
 *
 * This is deliberately type-scoped rather than a blanket allow-list: a property
 * name like `typeId` is only guaranteed safe on the type that documents it as
 * such. In `@minecraft/server` the **only** members documented as "accessible
 * even if {@link Entity.isValid} is false" are `Entity.id` and `Entity.typeId`
 * (inherited by `Player`/`SimulatedPlayer`). Every other handle — including
 * `Block.typeId` and `ContainerSlot.typeId` — can throw once invalidated, so
 * those types intentionally have no safe properties.
 *
 * Lookups are inheritance-aware, mirroring {@link DEFAULT_TRACKED_TYPES}: an
 * entry on a base type (e.g. `Entity`) applies to all of its subclasses.
 */
export const DEFAULT_SAFE_PROPERTIES: Readonly<
  Record<string, readonly string[]>
> = {
  Entity: ['id', 'typeId'],
};

/**
 * Synthetic guard key used to mark an entire function scope as receiving
 * pre-validated references (e.g. the body of a `ValidEventCallback`).
 */
export const PREVALIDATED_SCOPE_GUARD = '__prevalidated_scope__';
