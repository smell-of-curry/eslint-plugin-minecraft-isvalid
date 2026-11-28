# AGENTS.md

Guidance for AI agents and contributors working in this repository.

## What this project is

`eslint-plugin-minecraft-isvalid` is a small, focused, **type-aware** ESLint
plugin for the Minecraft Bedrock Script API (`@minecraft/server`). It ships
rules for `isValid` checking and execution-privilege violations, plus a `Valid*`
type-branding augmentation that the validity rules use to reason about which
references are known-valid.

## Repository layout

```
src/
  index.ts                 # plugin entry: meta, rules map, recommended config
  rules/
    require-is-valid-check.ts          # type: 'problem'  (default: error)
    no-unnecessary-is-valid-check.ts   # type: 'suggestion' (default: warn)
    require-execution-privilege.ts     # type: 'problem'  (default: error)
    require-chunk-loaded-check.ts      # type: 'problem'  (default: warn in recommended)
    require-is-valid-call-check.ts     # type: 'problem'  (default: error)
  utils/
    constants.ts   # brand string, sync-callback methods, privilege markers, rule defaults
    ast.ts         # AST shape helpers (no type info)
    types.ts       # TypeScript type-checker helpers + brand detection + JSDoc text
    privilege.ts   # execution-privilege context resolution
    chunk.ts       # isChunkLoaded guard key helpers for require-chunk-loaded-check
    scope.ts       # scope-graph helpers (outer-scope / callback reasoning)
    callbacks.ts   # "pre-validated callback" detection (event handlers)
    createRule.ts  # shared ESLintUtils.RuleCreator with docs URLs
    index.ts       # barrel re-export
valid-types.d.ts   # shipped @minecraft/server augmentation (the Valid* brand)
docs/rules/*.md    # one doc per rule (linked from each rule's meta.docs.url)
tests/
  rule-tester.ts   # type-aware RuleTester wired for vitest
  *.test.ts        # valid/invalid cases per rule
  fixtures/        # stub @minecraft/server + tsconfig for typed tests
```

## Core concepts (read before editing rules)

- **The brand.** A validated reference carries the structural property
  `__validMinecraftReferenceBrand` (see `VALID_REFERENCE_BRAND` in
  `utils/constants.ts`). It **must** stay in sync with `valid-types.d.ts`.
- **Plain vs. branded references.**
  - Plain (unbranded) tracked references must be validated before every
    non-safe use. Plain aliases are **not** auto-guarded at declaration.
  - Branded references are trusted in their synchronous scope (incl. sync
    `map`/`filter`/`forEach`) and flagged when captured into a deferred
    callback or used after a `for...of` body awaits. Pre-validated event
    parameters are valid in that callback only — nested deferred captures of
    those handles still need revalidation.
- **Invalidation points.** `await`/`yield`, deferred callbacks (`system.run`,
  `system.runTimeout`, `Promise.then`, event callbacks that close over outer
  handles, …), and awaiting `for...of` loops.
- **Safe properties.** Type-scoped (a `Record<typeName, string[]>`): only
  `Entity.id` / `Entity.typeId` are safe by default, inherited by subclasses.
  `typeId` is **not** assumed safe on `Block`, `ContainerSlot`, etc.
- **Tracked types/modules** are configurable; defaults live in
  `utils/constants.ts`. Tracking and safe-property lookups are
  **inheritance-aware** — they walk a value's base types, so listing a base
  (`Entity`, `Component`) covers every subclass.

## Conventions

- Keep `utils/` modules single-purpose. AST-only helpers (no `TypeChecker`) go
  in `ast.ts`; anything needing types goes in `types.ts`/`callbacks.ts`; scope
  graph logic goes in `scope.ts`.
- Rules are created via the shared `createRule` so docs URLs stay consistent.
- Every rule needs a matching `docs/rules/<name>.md` (the URL is generated from
  the rule name).
- Prefer early returns and one-line guards.
- Complete any JSDoc block you start (`@param`/`@returns`/`@throws`).

## Workflow

1. `npm install`
2. Make changes under `src/`.
3. Add or update tests in `tests/` (every behavior change needs a test).
4. `npm test` — type-aware rule tests (vitest).
5. `npm run typecheck && npm run lint && npm run format:check`
6. `npm run build` — emits `dist/`.

### Adding a new rule

1. Create `src/rules/<name>.ts` exporting the rule as the default export.
2. Register it in `src/index.ts` (`rules` map + recommended config if relevant).
3. Add `docs/rules/<name>.md`.
4. Add `tests/<name>.test.ts` with valid/invalid cases (cover edge cases:
   await, deferred callbacks, for-of-await, sync callbacks, event payloads,
   type-guard narrowing, safe properties).

## Testing notes

- Tests are **type-aware**: `tests/rule-tester.ts` points the parser at
  `tests/fixtures/tsconfig.json`, and `tests/fixtures/minecraft.d.ts` stubs the
  `@minecraft/server` surface (including the `Valid*` brand). Extend that stub
  when a test needs more API surface — do not add the real (beta) dependency.
- The rules fail silently on malformed input by design; assert behavior with
  `RuleTester`, never by eyeballing.

## Do not

- Do not change the brand string without updating `valid-types.d.ts` and every
  test fixture.
- Do not add `@minecraft/server` as a dependency; the shipped `valid-types.d.ts`
  is consumed by downstream projects that already have it.
- Do not commit `dist/` (it is built on publish via `prepublishOnly`).

## Learned User Preferences

- Do not add exhaustive per-component `Valid*` aliases (`ValidBlockSignComponent`,
  `ValidEntityHealthComponent`, …). Prefer `ValidMinecraftReference<T>` at call
  sites; named aliases only when a nested live handle needs rebranding.

## Learned Workspace Facts

- `require-chunk-loaded-check` discovers Dimension APIs via JSDoc
  `LocationInUnloadedChunkError` (doc text + `@throws` tags), keys proofs as
  `dimensionExpr@@locationExpr`, and does **not** treat `Entity.isValid` as a
  chunk proof. `Block` members are excluded (covered by isValid). Volume /
  `UnloadedChunksError` APIs are deferred. It only marks a direct `Dimension`
  call. A helper that already calls `isChunkLoaded` and throws a plain
  `Error` (`ItemHolder.create` → `Failed to spawn ItemHolder entity: chunk
not loaded`) hides `spawnEntity`, so callers such as the crate spin are
  not marked. `Dimension.playSound` does not document
  `LocationInUnloadedChunkError` either.
- `require-is-valid-call-check` discovers methods via JSDoc `DisconnectedError`
  (default modules `@minecraft/server` and `@minecraft/server-admin`). The
  proof is a no-arg `receiver.isValid()` **call** in the same synchronous
  stretch — a property read does not count, because on
  `AsyncPlayerJoinBeforeEvent` `isValid` is a method. Proofs clear after
  `await` / `yield` and do not cross deferred callbacks. `try/catch` is not a
  proof. Safe reads (`name`) are not targets.
- `ValidCallbackValue` already brands `BlockComponent` / `EntityComponent` /
  `ItemComponent` subtypes from `getComponent`. Inventory needs special aliases
  because `.container` stays a plain `Container` under class merge and must be
  intersected with `ValidContainer`; leaf components without nested handles do
  not. `Player.onScreenDisplay` is branded `ValidScreenDisplay` the same way —
  a live player’s screen display does not need a second `isValid` check.
  As of 0.2.0, ALL entity-subject after-event payloads stay unbranded
  (`entitySpawn`/`entityLoad`, die/hurt/hit/heal/health-changed, effectAdd,
  dataDrivenEntityTrigger, item drop/pickup, explosion/projectile/redstone
  sources, entity container open/close, `playerInteractWithEntity` target):
  after-events dispatch at end of tick, so the subject entity may already be
  removed (production `InvalidEntityError` on `entityHitEntity.hitEntity`).
  Before-events and acting-player after-event payloads (`itemUse.source`,
  `playerBreakBlock.player`, `chatSend.sender`, `scriptEventReceive`) stay
  branded. As of 0.5.0, `Block` fields on event payloads stay plain
  (`ValidEventPayload`): the chunk can already be unloaded, including on
  before-events. `getBlock` and raycasts stay branded. Passing a handle to a
  non-native parameter with no `Valid*` brand is not a use. An `await` in a
  `for`/`while`/`for-of` body invalidates loop-carried handles at the top of
  the next iteration. `tests/fixtures/tsconfig.json` must keep excluding
  `valid-types-stub/` — including it merges the SHIPPED `valid-types.d.ts`
  into the rule-test program via the consumer's triple-slash reference.
