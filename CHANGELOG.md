# Changelog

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
