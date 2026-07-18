# Changelog

## 0.1.4

### `valid-types`

- Keep `entitySpawn` and `entityLoad` payload entities unbranded. Earlier
  subscribers can remove the entity before later subscribers receive the same
  event, so those handlers must check `entity.isValid`.

### Tests / docs

- Cover `entitySpawn` / `entityLoad` requiring `isValid` before unsafe use,
  and allowing safe property reads (`id` / `typeId`) without a guard.
- Document the unbranded spawn/load contract in `require-is-valid-check` docs.

### Upgrade notes

After bumping, add `if (!entity.isValid) return;` (or equivalent) at the top of
`entitySpawn` / `entityLoad` handlers before any non-safe use. Remove any
assumption that those event payloads are already `ValidEntity`.

## 0.1.3

### `valid-types`

- Brand `Player.onScreenDisplay` as `ValidScreenDisplay`. A live player's screen
  display is a fresh handle (same contract as `Entity.getComponent`) — callers
  no longer need a second `display.isValid` check immediately after reading it.

### `require-is-valid-check` / brand detection

- Nested Valid\* members on **tracked handles** (e.g. `Player.onScreenDisplay`)
  no longer make the parent handle itself prevalidated. Previously, branding
  `onScreenDisplay` incorrectly treated plain `Player` parameters as already
  valid and silenced `missingIsValidCheck` on them.
- Add `typeIsTrackedHandle` and teach `typeOrMembersHavePrevalidatedBrand` to
  skip member-walk for tracked handle types (event payloads like
  `{ player: ValidPlayer }` still brand via members).

### Tests / docs

- Cover branded `onScreenDisplay` sync use and flag unnecessary
  `onScreenDisplay.isValid` checks.
- Document the `onScreenDisplay` branding contract in
  `require-is-valid-check` docs and `AGENTS.md`.

### Upgrade notes

After bumping, remove redundant `player.onScreenDisplay.isValid` guards when
the player is already known-valid (`ValidPlayer` or a prior `player.isValid`
check in the same sync stretch). Keep `player.isValid` after `await` /
deferred callbacks — only the display double-check is junk.

## 0.1.2

### `valid-types`

- Brand `getComponent('inventory')` containers as `ValidContainer` on entity /
  ender / item / block inventory components (class+interface merge cannot rewrite
  the class `.container` field alone).
- Brand fresh `ItemStack.getComponent` returns as Valid\*.
- Expand `ValidCallbackValue` coverage for inventory / item component returns.
- `exports["./valid-types"]` now includes a `default` condition (types-only
  exports break some resolvers).

### `no-unnecessary-is-valid-check`

- Treat bindings as known-valid when control-flow narrowing (e.g.
  `entity instanceof Player`) drops the optional Valid\* brand from the use-site
  type but the binding's **declared** type still carries it. Stops false
  negatives after `instanceof` on branded event entities like
  `EntityHitEntityAfterEvent.damagingEntity`.
- Do not flag `isValid` checks inside `catch` (try body may have invalidated
  the handle).

### Tests / fixtures

- Cover inventory container branding, `ItemStack.getComponent`, and
  `instanceof Player` on branded `entityHitEntity` payloads.

### Local consume (before npm publish)

```bash
# In the consumer repo .npmrc:
install-links=true

# package.json:
"eslint-plugin-minecraft-isvalid": "file:../eslint-plugin-minecraft-isvalid"

npm install
```

`install-links` packs `file:` deps into `node_modules` instead of symlinking.
Symlinks make `valid-types.d.ts` resolve `@minecraft/server` from the plugin
realpath (misses the consumer's install) and drop all Valid\* augmentations.
