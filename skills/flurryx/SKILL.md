---
name: flurryx
description: Signal-first reactive state management for Angular. Bridge RxJS streams into cache-aware stores, functional SWR loaders, optimistic updates with automatic rollback, fine-grained selectors, multi-source derivations, persistent hydration, SSR-safe registries, and DevTools. Use when generating or modifying Angular code that uses flurryx for state management, or when scaffolding new feature modules that follow flurryx patterns.
---

# flurryx

Signal-first reactive state management for Angular.

## When to Activate

- Creating or updating Angular state using `Store`, `createLoader`, `createKeyedLoader`, `syncToStore`, or `syncToKeyedStore`
- Adding optimistic mutations with automatic rollback (`optimisticUpdate`, `optimisticKeyedUpdate`)
- Reading state via fine-grained signal views (`store.select`, `store.selectKeyed`, `selectResource`, `selectKeyed`)
- Modeling per-entity caches with `KeyedResourceData<TKey, TValue>` and SWR background revalidation (`isRefreshing`)
- Wiring cross-store mirroring or multi-source derivations (`mirror`, `mirrorSelf`, `mirrorKeyed`, `derive`, `deriveSelf`, `deriveFrom`)
- Adding persistent message channels, automatic hydration/migrations (`hydrate`), history bounding (`maxHistory`, `maxMessages`), replay, or dead-letter recovery
- Configuring SSR-safe or component/route-scoped stores (`STORE_REGISTRY`, `provideStoreRegistry`, `provideStore`, `providedIn: null`)
- Wiring `@flurryx/devtools` (`createStoreDevtools`, `connectReduxDevTools`, `diffSnapshots`, `exportSession`)
- Reviewing AI-generated Angular code for flurryx correctness

## Library Anchors (Verify Before Coding)

Before writing code, verify these anchors exist in the active branch:

| Anchor            | What to look for                                                              |
| ----------------- | ----------------------------------------------------------------------------- |
| Store builder     | `Store.for<Config>().build(...)`, `provideStore(...)`, `.deriveFrom(...)`     |
| Resource wrappers | `ResourceState<T>` (with `isRefreshing`) and `KeyedResourceData<TKey, TValue>` (`Partial<Record<TKey, ResourceState<TValue>>>`) |
| Keyed & slot views| `store.get('KEY').for(idOrSignal)`, `store.select(key)`, `store.selectKeyed(key, idOrSignal)` |
| Cache invalidation| `store.invalidateCacheFor(key, id?)`, `store.onCacheInvalidate(key, cb)`      |
| Functional loaders| `createLoader(...)` and `createKeyedLoader(...)`                              |
| Optimistic API    | `optimisticUpdate(...)` and `optimisticKeyedUpdate(...)`                      |
| Rx operators      | `syncToStore` and `syncToKeyedStore`                                          |
| Legacy decorators | `@SkipIfCached` and `@Loading` (only when codebase already uses decorators)   |
| DevTools          | `@flurryx/devtools` (`createStoreDevtools`, `connectReduxDevTools`)           |

If one or more anchors are missing:

- Do not invent new flurryx APIs
- Prefer confirmed imports from `flurryx`, `flurryx/http`, and `@flurryx/devtools`
- Call out the mismatch clearly in the final message

## Hard Rules

- Never use `any`
- Never let components subscribe to flurryx loading flows; components read signals, facades/services own writes and subscriptions
- Prefer the interface-based builder: `Store.for<Config>().build()`
- Use `UPPER_SNAKE_CASE` store keys such as `TASKS`, `TASK_DETAIL`, `TASK_CREATION`
- **Prefer `createLoader` / `createKeyedLoader`** over `@SkipIfCached` + `@Loading` for new code (zero `experimentalDecorators`, built-in `strategy: 'switch'` race-condition cancellation, SWR `isRefreshing`, and safe error handling)
- If using legacy `@SkipIfCached` / `@Loading`, keep `@SkipIfCached` outermost and `@Loading` directly beneath it, and only apply `@SkipIfCached` when the resource is intentionally cacheable
- Prefer `store.select(key)` and `store.selectKeyed(key, idOrSignal)` over writing repetitive `computed()` boilerplate in components
- Use `syncToKeyedStore` or `createKeyedLoader` for keyed resources instead of hand-rolled `Record` updates
- In SSR applications (`@angular/ssr`), use `provideStoreRegistry()` + `inject(STORE_REGISTRY).clearAll()` instead of global `clearAllStores()` to isolate concurrent requests
- Prefer importing application-facing APIs from `flurryx`; use `flurryx/http` only for `httpErrorNormalizer` and `@flurryx/devtools` for inspector / Redux DevTools integration
- Never subclass `BaseStore` directly unless the codebase already has an established custom-store pattern

## Architecture Overview

```text
UI layer (signals/views) --> flurryx orchestration layer (facade/service) --> async/data layer
```

- flurryx is architecture-agnostic and does not require Clean Architecture, hexagonal layering, or a specific folder structure
- Match the host application's existing architecture (facades, plain Angular services, or Clean Architecture ports/adapters)

## Import Conventions

```typescript
import {
  Store,
  provideStore,
  STORE_REGISTRY,
  provideStoreRegistry,
  createLoader,
  createKeyedLoader,
  optimisticUpdate,
  optimisticKeyedUpdate,
  syncToStore,
  syncToKeyedStore,
  selectResource,
  selectKeyed,
  immutable,
} from "flurryx";
import type { KeyedResourceData, ResourceState } from "flurryx";
import { httpErrorNormalizer } from "flurryx/http";
import { connectReduxDevTools, createStoreDevtools } from "@flurryx/devtools";
```

## Primary Patterns

### Store Definition (Root, Scoped, Hydrated, Bounded)

Prefer the interface-based builder for new code:

```typescript
import { Store, createLocalStorageStoreMessageChannel } from "flurryx";

interface ProductStoreConfig {
  LIST: Product[];
  DETAIL: KeyedResourceData<string, Product>;
}

export const ProductStore = Store.for<ProductStoreConfig>().build({
  maxHistory: 50,
});

// High-frequency streaming store (0 snapshots & 0 acknowledged message records)
export const StreamStore = Store.for<StreamConfig>().build({
  historyLimit: 0,
});
// Wrap immutable/never-mutated payloads with `immutable(value)` to deep-freeze
// and share them by reference (O(1) zero-copy) across updates and snapshots:
store.updateKeyedOne("MESSAGES", id, immutable(rows));
```

**Component/Route-scoped store (`providedIn: null`)**:

```typescript
export const CheckoutStore = Store.for<CheckoutConfig>().build({
  providedIn: null,
});

@Component({
  providers: [provideStore(CheckoutStore)],
})
export class CheckoutComponent {
  readonly store = inject(CheckoutStore);
}
```

**Persistent store with automatic hydration & migration**:

```typescript
export const SettingsStore = Store.for<SettingsConfig>().build({
  channel: createLocalStorageStoreMessageChannel({
    storageKey: "app.settings",
    maxMessages: 100,
  }),
  maxHistory: 50,
  hydrate: {
    version: 2,
    migrate: (snapshot, version) => snapshot,
  },
});
```

### Functional Loader Pattern (Recommended — No Decorators)

Use `createLoader` / `createKeyedLoader` for type-safe caching, Stale-While-Revalidate (`isRefreshing`), and race-condition cancellation (`strategy: 'switch' | 'exhaust' | 'merge'`):

```typescript
import { Injectable, inject } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { createLoader, createKeyedLoader } from "flurryx";
import { httpErrorNormalizer } from "flurryx/http";

@Injectable({ providedIn: "root" })
export class ProductFacade {
  private readonly http = inject(HttpClient);
  private readonly store = inject(ProductStore);

  readonly listLoader = createLoader(
    this.store,
    "LIST",
    (query = "") => this.http.get<Product[]>(`/api/products?q=${query}`),
    {
      cache: { staleTime: 30_000, ttl: 300_000 },
      strategy: "switch",
      errorNormalizer: httpErrorNormalizer,
    }
  );

  readonly detailLoader = createKeyedLoader(
    this.store,
    "DETAIL",
    (id: string) => this.http.get<Product>(`/api/products/${id}`),
    {
      cache: { staleTime: 30_000, ttl: 300_000 },
      strategy: "switch",
      errorNormalizer: httpErrorNormalizer,
    }
  );
}
```

- `listLoader.load(query)` respects `staleTime` (SWR background refresh via `isRefreshing: true`) and `ttl`
- `listLoader.refresh(query)` forces a background revalidation while keeping existing data visible
- `listLoader.cancel()` aborts in-flight work; `listLoader.invalidate()` clears cache + slot
- `listLoader.view` exposes `{ state, data, isLoading, isRefreshing, isSuccess, isError, status, errors }`
- `detailLoader.select(idOrSignal)` exposes a fine-grained per-entity view (`{ entity, isLoading, isRefreshing, isSuccess, isError, status, errors }`)

### Component Pattern (Fine-Grained Selectors)

```typescript
import { Component, inject, input } from "@angular/core";

@Component({
  template: `
    @if (products.isLoading()) { <app-spinner /> }
    @if (products.isRefreshing()) { <app-refresh-badge /> }
    @if (products.isError()) { <app-errors [errors]="products.errors()" /> }
    @for (item of products.data() ?? []; track item.id) {
      <product-card [product]="item" />
    }
  `,
})
export class ProductListComponent {
  private readonly facade = inject(ProductFacade);
  readonly products = this.facade.listLoader.view;

  constructor() {
    this.facade.listLoader.load();
  }
}
```

For keyed entities, use either `detailLoader.select(idOrSignal)` / `store.selectKeyed(key, idOrSignal)` or the keyed signal accessor `store.get('DETAIL').for(idOrSignal)` (which returns `Signal<ResourceState<TValue>>` directly and is pure/NG0600-safe inside Angular `computed()`):

```typescript
export class ProductDetailComponent {
  private readonly facade = inject(ProductFacade);
  readonly productId = input.required<string>();
  // Option A: fine-grained view (entity(), isLoading(), isRefreshing(), errors())
  readonly product = this.facade.detailLoader.select(this.productId);
  // Option B: direct per-key ResourceState signal via .for(idOrSignal)
  readonly productState = this.facade.store.get("DETAIL").for(this.productId);
}
```

### Optimistic Updates with Automatic Rollback

Use `optimisticUpdate` / `optimisticKeyedUpdate` for instant UI feedback with isolated rollback on failure (without disturbing concurrent updates to other slots or sibling keyed entities):

```typescript
await optimisticUpdate(this.store, "LIST", {
  optimistic: (list = []) => [...list, tempProduct],
  request: () => this.http.post<Product>("/api/products", payload),
  mapResponse: (saved, list) =>
    list.map((p) => (p.id === tempProduct.id ? saved : p)),
  errorNormalizer: httpErrorNormalizer,
  deadLetterCommand: { type: "products.create", payload },
});

await optimisticKeyedUpdate(this.store, "DETAIL", productId, {
  optimistic: (prev) => ({ ...prev!, price: newPrice }),
  request: () => this.http.patch<Product>(`/api/products/${productId}`, { price: newPrice }),
  errorNormalizer: httpErrorNormalizer,
});
```

### Mirroring & Multi-Source Derivation

Use `.mirror()`, `.mirrorSelf()`, `.derive()`, `.deriveSelf()`, `.mirrorKeyed()`, and `.deriveFrom()` (with optional `syncInitial: true`; `DestroyRef` is auto-wired when created in an Angular injector):

```typescript
export const DashboardStore = Store.for<DashboardConfig>()
  .deriveFrom(
    [
      [ProjectsStore, "SELECTED_PROJECT"],
      [TasksStore, "TASKS"],
    ] as const,
    "FILTERED_TASKS",
    {
      mapData: ([project, tasks]) =>
        (tasks ?? []).filter((t) => !project || t.projectId === project.id),
      syncInitial: true,
    }
  )
  .build();
```

### Legacy Decorator Pattern (Existing Codebases Only)

If an existing codebase already uses `experimentalDecorators: true` with `@SkipIfCached` and `@Loading`:

```typescript
@SkipIfCached("LIST", (i: ProductFacade) => i.store)
@Loading("LIST", (i: ProductFacade) => i.store)
loadProducts() {
  this.http
    .get<Product[]>("/api/products")
    .pipe(syncToStore(this.store, "LIST", { errorNormalizer: httpErrorNormalizer }))
    .subscribe({ error: () => {} });
}
```

- `@SkipIfCached` MUST be outermost, directly above `@Loading`
- `syncToStore` and `syncToKeyedStore` enforce compile-time type matching against the target slot and complete on first emission by default (`completeOnFirstEmission: true`) even when other options are passed

### SSR Isolation & Cache Invalidation

- Invalidate cache **without wiping visible store state** (works with `createLoader`, `createKeyedLoader`, and `@SkipIfCached`, and propagates through `mirrorKey` / `collectKeyed`):
  - Whole slot: `store.invalidateCacheFor("LIST")`
  - Single keyed entity: `store.invalidateCacheFor("DETAIL", id)`
- Clear store state:
  - Single slot: `store.clear("LIST")`
  - Single keyed entity: `store.clearKeyedOne("DETAIL", id)`
  - Single store: `store.clearAll()`
  - Browser global reset: `clearAllStores()`
- **SSR per-request reset (recommended in `@angular/ssr`)**: provide `provideStoreRegistry()` in application/route providers and call `inject(STORE_REGISTRY).clearAll()`
- **Mirroring**: `mirrorKey` is **bidirectional by default** (`direction: 'bidirectional'`, with loop protection); pass `{ direction: 'source-to-target' }` for one-way mirroring.

### History, Replay & `@flurryx/devtools`

```typescript
store.undo();
store.redo();
store.restoreStoreAt(0);
store.restoreResource("LIST", 1);
store.replay(12);
store.replayDeadLetters();
```

Connect to Chrome Redux DevTools Extension in 1 line (safe no-op in SSR or without extension):

```typescript
import { DestroyRef, inject } from "@angular/core";
import { connectReduxDevTools } from "@flurryx/devtools";

connectReduxDevTools(this.store, {
  name: "ProductStore",
  destroyRef: inject(DestroyRef),
});
```

Or build a custom multi-store inspector with `createStoreDevtools`, `diffSnapshots`, and `exportSession` / `parseDevtoolsSession`.

## Anti-Patterns

- Do not subscribe in components for flurryx-backed fetches
- Do not mutate store state directly from components
- Do not use `@SkipIfCached` / `@Loading` in new code when `createLoader` / `createKeyedLoader` fits cleanly
- Do not put `@Loading` above `@SkipIfCached` when maintaining decorator-based code
- Do not call global `clearAllStores()` inside SSR request handlers (use `inject(STORE_REGISTRY).clearAll()`)
- Do not use `store.undo()` to implement optimistic rollback (use `optimisticUpdate` / `optimisticKeyedUpdate` so concurrent slot/key mutations are preserved)
- Do not write 4 manual `computed()` properties per slot when `store.select()` / `store.selectKeyed()` provides them out of the box
- Do not omit `maxHistory` / `historyLimit` / `maxMessages` on long-lived high-frequency stores (use `historyLimit: 0` + `immutable(payload)` for hot streaming stores)

## Quick Reference

| Task                           | Preferred API                                                        |
| ------------------------------ | -------------------------------------------------------------------- |
| Define a root store            | `Store.for<Config>().build({ maxHistory: 50 })` (or `{ historyLimit: 0 }` for hot streams) |
| Zero-copy frozen payload       | `immutable(value)` — deep-freezes and skips `cloneValue()` on writes |
| Define a scoped store          | `Store.for<Config>().build({ providedIn: null })` + `provideStore()` |
| Hydrate from localStorage      | `.build({ channel, hydrate: true \| { version, migrate } })`         |
| Fine-grained slot view         | `store.select('LIST')` / `selectResource(store, 'LIST')`             |
| Fine-grained keyed view        | `store.selectKeyed('DETAIL', idOrSignal)` or `store.get('DETAIL').for(idOrSignal)` |
| Invalidate cache (keep UI data)| `store.invalidateCacheFor('LIST')` / `store.invalidateCacheFor('DETAIL', id)` |
| Async loader (SWR + switch)    | `createLoader(store, 'LIST', fetcher, { cache: { staleTime, ttl } })`|
| Keyed loader (per-ID SWR)      | `createKeyedLoader(store, 'DETAIL', fetcher, { cache: ... })`        |
| Optimistic mutation + rollback | `optimisticUpdate(...)` / `optimisticKeyedUpdate(...)`               |
| Multi-source derivation        | `.deriveFrom([[StoreA, 'A'], [StoreB, 'B']], 'OUT', { mapData })`    |
| SSR-safe store clearing        | `provideStoreRegistry()` + `inject(STORE_REGISTRY).clearAll()`       |
| Chrome Redux DevTools bridge   | `connectReduxDevTools(store, { name, destroyRef })`                  |
| Multi-store inspector & diff   | `createStoreDevtools([{ name, store }])`, `diffAt()`, `exportSession`|
