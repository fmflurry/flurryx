# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.5.1] — 2026-12-28

### Added

- **`immutable<T>(value: T): T` (`@flurryx/store`, `flurryx`)** — deep-freezes a value and marks it so store updates, message log entries, and snapshots share it by reference in O(1) instead of deep-cloning it on every write.
- **Full `historyLimit` support (`@flurryx/store`)** — bounds both snapshot history and acknowledged in-memory channel message retention (`limit` option on `createInMemoryStoreMessageChannel`), including `historyLimit: 0` to disable snapshotting and acknowledged message retention entirely on high-frequency stores.

## [1.5.0] — 2026-12-28

### Restored & Unified (100% backward-compatible with `1.3.5` + all `1.4.0` features)

- **Keyed resource model & `.for(idOrSignal)` signal API (`@flurryx/core`, `@flurryx/store`)** — restored `KeyedResourceData<TKey, TValue> = Partial<Record<TKey, ResourceState<TValue>>>` (with `isRefreshing` SWR support per entry) and `store.get('KEY').for(idOrSignal)` pure read-only Angular signals (safe inside `computed()` without `NG0600`), alongside `store.selectKeyed(key, idOrSignal)`.
- **Non-destructive cache invalidation (`@flurryx/store`, `@flurryx/rx`)** — restored `store.invalidateCacheFor(key, resourceKey?)` and `store.onCacheInvalidate(key, cb)`, wired automatically into `createLoader`, `createKeyedLoader`, `@SkipIfCached`, `mirrorKey`, and `collectKeyed` so caches can be invalidated without wiping visible UI state.
- **Bidirectional `mirrorKey` (`@flurryx/store`)** — restored default `direction: 'bidirectional'` with loop prevention and cache-invalidation forwarding (pass `{ direction: 'source-to-target' }` for one-way mirroring), combined with `1.4.0`'s `syncInitial` and `DestroyRef` support.
- **Angular `NG0600` & keyed initialization fixes (`@flurryx/store`)** — wrapped `LazyStore.getOrCreate()` key-registry updates in Angular `untracked()`, ensured `startKeyedLoading` / `startKeyedRefreshing` initialize empty keyed maps on first fetch, and added `historyLimit` as an alias for `maxHistory` on `StoreOptions`.

## [1.4.0] — 2026-12-28

### Added

- **Functional loaders with SWR & concurrency control (`@flurryx/rx`)** — `createLoader` and `createKeyedLoader` replace `@SkipIfCached` + `@Loading` without `experimentalDecorators`, adding `strategy: 'switch' | 'exhaust' | 'merge'` (default `'switch'`), `cache: { staleTime, ttl }`, `refresh()`, `cancel()`, `invalidate()`, and safe error swallowing.
- **Stale-While-Revalidate (`isRefreshing`)** — `ResourceState.isRefreshing`, `KeyedResourceData.isRefreshing`, `isAnyKeyRefreshing()`, `store.startRefreshing()`, and `store.startKeyedRefreshing()` keep existing data visible during background revalidation.
- **Fine-grained signal selectors (`@flurryx/store`)** — `selectResource` / `store.select(key)` and `selectKeyed` / `store.selectKeyed(key, idOrSignal)` expose reactive computed views with per-entity isolation.
- **Optimistic updates with automatic isolated rollback (`@flurryx/rx`)** — `optimisticUpdate` and `optimisticKeyedUpdate` apply immediate UI mutations and roll back only the target slot or keyed entity on failure without disturbing concurrent edits.
- **Persistent hydration & migrations (`@flurryx/store`)** — `hydrate: true | { version, migrate }` restores state and undo/redo history from persistent channels on boot without duplicating messages.
- **Multi-source derivation & initial sync (`@flurryx/store`)** — `deriveFrom` / `.deriveFrom()`, `syncInitial` on `mirrorKey` / `deriveKey` / `collectKeyed`, and automatic `DestroyRef` cleanup.
- **SSR-safe registry & DI scoping (`@flurryx/store`)** — `StoreRegistry`, `STORE_REGISTRY`, `provideStoreRegistry()`, `isolateRegistry`, `providedIn` on `.build()`, and `provideStore(token)`.
- **New `@flurryx/devtools` package** — `createStoreDevtools`, `diffSnapshots`, `exportSession` / `parseDevtoolsSession`, `formatDeadLetterDisplay`, and 1-line `connectReduxDevTools(store)` bridge.
- **Skill eval suite (`skills/flurryx/evals`)** — automated API grounding, dataset validation, and TypeScript compilation evals for `skills/flurryx/SKILL.md`.

### Performance

- **Structural sharing for snapshots** — unchanged slots share immutable snapshot references in O(1) instead of deep-cloning every slot on every write.
- **Fast-path deep cloning & deduplicated replay clones** — cut redundant deep-clones per mutation from ~10× down to 1–2×, with plain-object/array fast paths in `cloneValue`.
- **O(1) in-memory channel & bounded history/messages** — `Map`-backed in-memory channel, O(1) `messages()` fast path, and `maxHistory` / `maxMessages` bounds.
- **Compact storage serialization & caching** — native JSON serialization (~60% smaller, backward-compatible with legacy payloads), raw-string parse cache, and O(log M) exponential quota eviction.
- **`WeakRef` store tracking** — prevents memory leaks for short-lived/scoped stores.

### Fixed

- Strict payload/key typing on `syncToStore`, `syncToKeyedStore`, `updateKeyedOne`, `clearKeyedOne`, `startKeyedLoading`, and automatic `TEntity` inference on `.mirrorKeyed()`.
- `completeOnFirstEmission` default in `syncToStore` and `syncToKeyedStore` now remains `true` when passing other options.
- `@SkipIfCached` now properly expires the first-loaded keyed item after `timeoutMs` and uses canonical, circular-safe argument serialization.

## [1.0.1] — 2026-04-08

### Added

- **Reactive store metadata signals** — stores now expose reactive `history`, `messages`, `currentIndex`, and `keys` signals on the public store contract, making devtools and other UI observers subscribe without polling snapshot getters.

### Fixed

- **Public store typings** — the public reactive store contract now preserves typings correctly for signal-backed stores after the `1.0.0` release, including replay/history access through the shared interface.

### Changed

- **Store internals** — constructor field typing and history-driver wiring were refactored to support the new reactive metadata signals without changing the release line's public package layout.

## [1.0.0] — 2026-04-07

First stable release. The public API is now considered stable and follows semver going forward.

### Added

- **Message queueing and history** — every store mutation is now a typed, immutable message published to an internal broker channel. Messages are tracked
  with stable numeric ids, delivery status, and attempt counts.
- **History and time travel** — full store snapshots are captured after each acknowledged message. Navigate with `restoreStoreAt(index)`, `undo()`, `redo()`, and
  `getCurrentIndex()`.
- **Message replay** — re-execute previously published messages by id with `replay(id)` or `replay(ids)`. Creates new acknowledged history entries.
- **Dead-letter recovery** — failed messages are moved to a dead-letter queue instead of crashing the store. Inspect with `getDeadLetters()`, retry with
  `replayDeadLetter(id)` or `replayDeadLetters()`.
- **Pluggable message channels** — `createInMemoryStoreMessageChannel` (default), `createLocalStorageStoreMessageChannel`,
  `createSessionStorageStoreMessageChannel`, `createCompositeStoreMessageChannel`, and `createStorageStoreMessageChannel` for custom adapters.
- **Built-in serialization** — storage-backed channels automatically round-trip `Date`, `Map`, `Set`, `undefined`, and nested objects. Custom
  `serialize`/`deserialize` hooks supported.
- **`cloneValue` utility** — exported deep-clone function handling `Date`, `Map`, `Set`, circular references, and prototype chains.
- **`getMessages()` / `getMessages(key)`** — inspect the full message log or filter by store key.
- **`getHistory()` / `getHistory(key)`** — inspect snapshot history, optionally filtered to a single key.

### Changed

- **onUpdate hook error isolation** — a throwing `onUpdate` hook no longer prevents other hooks from firing or routes the message to the dead-letter queue.
  All hooks execute; errors are deferred via `queueMicrotask` and surface as uncaught exceptions without breaking the store.
- **localStorage quota handling** — storage-backed channels now gracefully handle `QuotaExceededError` by evicting the oldest messages until the write
  succeeds, instead of silently failing.

## [0.8.4] — 2026-03-28

### Added

- JSDoc comments on all public APIs.
- Taskflurry sample app showcasing full flurryx usage with Clean Architecture.

### Fixed

- `stopLoading` no longer clears `errors` and `status` — only sets `isLoading: false`.

### Changed

- Sample app uses `Store.for<Config>()` interface-based syntax.
- Sample app enables zoneless change detection (no zone.js).

## [0.8.0] — 2026-03-20

### Added

- `clearAllStores()` global helper for app-wide cache resets (logout, tenant switching).
- `mirrorSelf(sourceKey, targetKey)` builder method for intra-store synchronization.

### Changed

- Improved store type safety across the builder API.

## [0.7.6] — 2026-03-18

### Changed

- `store.get(key)` now returns a **read-only `Signal`** instead of `WritableSignal`, enforcing strict encapsulation.

## [0.7.5] — 2026-03-17

### Added

- `clearKeyedOne(key, resourceKey)` for per-entity cache invalidation in keyed slots.
- Clearing store data documentation in root and store READMEs.

## [0.7.3] — 2026-03-15

### Added

- Keyed operations on `IStore` and `LazyStore`: `updateKeyedOne`, `clearKeyedOne`, `startKeyedLoading`.
- `.mirrorKeyed()` builder method for accumulating single-entity fetches into `KeyedResourceData` caches.

## [0.7.1] — 2026-03-13

### Added

- `mirrorKey(source, sourceKey, target, targetKey?, options?)` utility for cross-store synchronization.
- `collectKeyed(source, sourceKey, target, targetKey?, options?)` utility for building keyed caches from single-entity sources.
- `.mirror()` builder method for declarative store mirroring.

## [0.7.0] — 2026-03-12

### Changed

- `syncToStore` and `syncToKeyedStore` now accept the `IStore` interface instead of concrete store classes.

## [0.6.2] — 2026-03-10

### Added

- `Store.for<Config>().build()` interface-based builder — the recommended store creation pattern. Type-safe with zero boilerplate.

## [0.6.0] — 2026-03-08

### Added

- `Store` fluent builder API (`Store.resource('KEY').as<T>().build()`).
- Enum-constrained builder (`Store.for(enum).resource(...).build()`).

## [0.5.0] — 2026-03-05

### Added

- Initial release of the flurryx signal-first reactive state toolkit.
- `@flurryx/core` — shared types, `ResourceState`, `KeyedResourceData`, cache constants.
- `@flurryx/store` — `BaseStore` with Angular signals, `onUpdate` hooks, loading/error lifecycle.
- `@flurryx/rx` — `syncToStore`, `syncToKeyedStore`, `@SkipIfCached`, `@Loading`, error normalization.
- `flurryx` umbrella package re-exporting all three packages.
