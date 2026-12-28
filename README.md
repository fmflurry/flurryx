<p align="center">
  <img src="assets/picto.svg" alt="" width="64" />
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo.svg" />
    <img src="assets/logo.svg" alt="flurryx" width="480" />
  </picture>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/flurryx">
    <img src="https://img.shields.io/npm/v/flurryx?color=dd0031" alt="flurryx version" />
  </a>
  <a href="https://github.com/fmflurry/flurryx/actions/workflows/ci.yml">
    <img src="https://github.com/fmflurry/flurryx/actions/workflows/ci.yml/badge.svg?branch=master" alt="Build status" />
  </a>
  <a href="https://github.com/fmflurry/flurryx/actions/workflows/ci.yml">
    <img src="https://img.shields.io/badge/coverage-86%25-brightgreen" alt="Coverage 86%" />
  </a>
  <a href="https://angular.dev/">
    <img src="https://img.shields.io/badge/Angular-%3E%3D17-dd0031" alt="Angular >=17" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" />
  </a>
</p>

<p align="center">
  <strong>Signal-first reactive state management for Angular.</strong><br />
  Bridge RxJS streams into cache-aware stores, functional SWR loaders, optimistic updates, fine-grained selectors, multi-source derivations, replayable history, and DevTools.
</p>

<p align="center">
  <a href="https://fmflurry.github.io/flurryx/">Live demo</a>
  ·
  <a href="#in-action">In action</a>
  ·
  <a href="#feature-summary">Feature summary</a>
  ·
  <a href="#getting-started">Getting started</a>
  ·
  <a href="#devtools-flurryxdevtools">DevTools</a>
  ·
  <a href="samples/taskflurry">Taskflurry sample</a>
</p>

> **See it in action** — [**Taskflurry**](https://fmflurry.github.io/flurryx/) is a live demo app built with Angular 21 (zoneless, no zone.js dependency) and flurryx. It showcases store definitions, facade workflows, keyed resources with per-entity loading and errors, replayable history, and Clean Architecture layering. Try the [live demo](https://fmflurry.github.io/flurryx/) or browse the [source code](samples/taskflurry).

flurryx bridges the gap between RxJS async operations and Angular signals. Define a store, wire requests through functional SWR loaders or RxJS operators, read fine-grained signals in your templates, apply optimistic mutations with isolated rollback, persist and hydrate state through message channels, and inspect everything in Redux DevTools. No actions, no reducers, no effects boilerplate.

## In Action

TaskFlurry is a demo Angular application built with Flurryx to showcase the library’s capabilities.

It demonstrates how to manage shared state, structure facade-driven workflows, and leverage built-in history to make state transitions explicit and easy to inspect.

### Store History Time Travel

> **Replayable state out of the box. Jump back, restore, move on.** A deleted task is restored by jumping directly to the exact store history entry that brought it out of the list. This is the kind of inspectable, replayable state flow flurryx gives you without building custom devtools first.

<img src="assets/readme/history-time-travel.gif" alt="Store history time travel in Taskflurry" />

### Projects to Tasks Drill-down

> **Derived state without UI drift.** Selecting a project immediately reshapes the task view from shared store state. The UI stays coherent because the project context and the derived task list are driven from the same reactive foundation.

<img src="assets/readme/projects-to-tasks.gif" alt="Projects to tasks drill-down in Taskflurry" />

### Task Creation Flow

> **Fast workflows, no ceremony.** From context to success state, no reducer overhead. It shows how flurryx keeps normal app workflows simple without pushing everything through reducer-heavy ceremony.

<img src="assets/readme/create-task.gif" alt="Task creation flow in Taskflurry" />

### Task Update Flow

> **Edit in place. Stay in sync.** Editing a task updates the detail view in place with the new status and content. Update once, UI follows, history included.

<img src="assets/readme/update-task.gif" alt="Task update flow in Taskflurry" />

### Delete Task Flow

> **Simple changes, fully traceable.** Deleting from the list immediately updates the visible state with no extra reducer wiring or action choreography. Minimal logic, full visibility.

<img src="assets/readme/delete-task.gif" alt="Delete task flow in Taskflurry" />

## What It Looks Like

Define a store. Inject it. Read signals. That's it.

```typescript
import { Store } from "flurryx";
import type { KeyedResourceData } from "flurryx";

interface ProductStoreConfig {
  LIST: Product[];
  DETAIL: KeyedResourceData<string, Product>;
}

export const ProductStore = Store.for<ProductStoreConfig>().build({
  maxHistory: 50,
});
```

One interface, one line — you get a fully typed, injectable store with loading/refreshing state, error tracking, fine-grained selectors, and bounded history built in.

**Need HTTP with caching, SWR, and race-condition cancellation?** Create a functional loader (zero `experimentalDecorators` required):

```typescript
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
```

**Read fine-grained signals directly in your component:**

```typescript
@Component({
  template: `
    @if (products.isLoading()) { <spinner /> }
    @if (products.isRefreshing()) { <refresh-badge /> }
    @if (products.isError()) { <error-banner [errors]="products.errors()" /> }
    @for (product of products.data() ?? []; track product.id) {
      <product-card [product]="product" />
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

No `async` pipe. No `subscribe`. No manual unsubscription. `isLoading`, `isRefreshing`, `isError`, and `errors` are already computed signals — you just read them.

**Need optimistic UI with automatic rollback?**

```typescript
await optimisticUpdate(this.store, "LIST", {
  optimistic: (list = []) => [...list, tempProduct],
  request: () => this.http.post<Product>("/api/products", payload),
  mapResponse: (saved, list) =>
    list.map((p) => (p.id === tempProduct.id ? saved : p)),
});
```

**Need undo/redo or Chrome Redux DevTools?** It's already there:

```typescript
store.undo();
store.redo();
store.restoreStoreAt(0); // back to initial state

// 1-line Chrome Redux DevTools bridge (with time-travel)
connectReduxDevTools(store, { name: "ProductStore", destroyRef });
```

The store is the foundation. Layer on functional loaders, optimistic updates, multi-source derivations, persistent hydration, SSR registries, and DevTools when your app needs them — not before.

---

## Why flurryx?

Angular signals are great for synchronous reactivity, but real applications still need RxJS for HTTP calls, WebSockets, and other async sources. The space between "I fired a request" and "my template shows the result" is where complexity piles up:

| Problem               | Without flurryx                              | With flurryx                                                               |
| --------------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| Loading & SWR         | Manual boolean flags, stale UI flashes       | `view.isLoading()` / `view.isRefreshing()` from `store.select(key)`        |
| Error handling        | Scattered `catchError`, inconsistent shapes  | Normalized `{ code, message }[]` on every slot                             |
| Caching & race cancel | Custom `shareReplay` / `switchMap` plumbing  | `createLoader` / `createKeyedLoader` with SWR & `strategy: 'switch'`       |
| Optimistic mutations  | Fragile manual snapshots & rollback bugs     | `optimisticUpdate` / `optimisticKeyedUpdate` with isolated rollback        |
| Keyed resources       | Separate state per ID, boilerplate explosion | `KeyedResourceData` + `store.selectKeyed(key, idOrSignal)`                 |
| Persistence & SSR     | Hand-rolled storage sync, SSR state leaks    | `hydrate` with migrations + `provideStoreRegistry()` per-request isolation |
| Replay & DevTools     | Ad hoc logging, custom inspectors            | Built-in history, replay, dead letters + `@flurryx/devtools`               |

flurryx stays modular and small on purpose: a typed signal store builder, functional SWR loaders and RxJS operators, optimistic mutation helpers, store composition utilities, a high-performance transactional broker with pluggable channels, and an optional DevTools package.

### How it stacks up

| Capability                        | NgRx                                     | NGXS                  | Elf                | **flurryx**                                              |
| --------------------------------- | ---------------------------------------- | --------------------- | ------------------ | -------------------------------------------------------- |
| Store definition                  | Actions + Reducers + Selectors           | State class + Actions | Repository + Store | **One interface**                                        |
| Boilerplate for a CRUD feature    | ~8 files                                 | ~5 files              | ~4 files           | **~2 files**                                             |
| Signal-native                     | Adapter needed                           | No                    | No                 | **Built-in + fine-grained `select()` / `selectKeyed()`** |
| Loading / SWR / error per slot    | Manual                                   | Manual                | Partial            | **Automatic (`isLoading`, `isRefreshing`, `errors`)**    |
| Per-entity keyed state            | @ngrx/entity (extra package)             | Manual                | Manual             | **Built-in `KeyedResourceData` + `createKeyedLoader`**   |
| Cache, SWR & race cancellation    | Manual                                   | Manual                | Manual             | **`createLoader` (`staleTime`, `ttl`, `switch`/`exhaust`)** |
| Optimistic rollback               | Manual                                   | Manual                | Manual             | **Built-in isolated `optimisticUpdate` / keyed variant** |
| **Built-in undo / redo / replay** | **No**                                   | **No**                | **No**             | **Yes — O(1) structural snapshots + dead-letter queue**  |
| Persistence & hydration           | External plugin                          | External plugin       | External plugin    | **Pluggable channels + `hydrate` & schema migrations**   |
| SSR request isolation             | Manual                                   | Manual                | Manual             | **Built-in `STORE_REGISTRY` + scoped `provideStore()`**  |
| DevTools                          | `@ngrx/store-devtools`                   | Plugin                | Plugin             | **`@flurryx/devtools` (Redux DevTools + inspector)**     |
| Learning curve                    | Steep (Redux concepts)                   | Moderate              | Low-moderate       | **Low (signals + RxJS you already know)**                |
| Best for                          | Teams already invested in Redux patterns | Medium-large apps     | Any size, flexible | **Any size — from simple CRUD to complex stateful apps** |

---

## Feature Summary

<table>
<tr>
<td width="50%" valign="top">

### Store, Signals & SSR

- **Typed signal stores** — interface in, read-only signals out
- **Fine-grained selectors** — `store.select(key)` & `store.selectKeyed(key, idOrSignal)`
- **Loading, SWR & error lifecycle** — `isLoading`, `isRefreshing`, `status`, `errors`
- **Keyed entity caches** — per-entity loading, refreshing, status, errors
- **Scoped DI & SSR safety** — `providedIn: null` + `provideStore()`, `STORE_REGISTRY` + `provideStoreRegistry()`

</td>
<td width="50%" valign="top">

### Loaders, Optimistic UI & RxJS Bridge

- **Functional SWR loaders** — `createLoader` & `createKeyedLoader` (`staleTime`, `ttl`, `switch` / `exhaust` / `merge`, zero decorators)
- **Optimistic updates** — `optimisticUpdate` & `optimisticKeyedUpdate` with isolated rollback
- **RxJS operators** — `syncToStore` & `syncToKeyedStore`
- **Legacy decorators** — `@SkipIfCached` & `@Loading` (optional)
- **Pluggable errors** — `defaultErrorNormalizer` & `flurryx/http`

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Message Broker, Persistence & Perf

- **Structural-sharing snapshots** — O(1) snapshot capture for unchanged slots + fast-path cloning
- **Bounded history & channels** — `maxHistory` and `maxMessages` caps
- **Hydration & migrations** — `hydrate: true | { version, migrate }` on boot
- **History, replay & dead letters** — `undo`, `redo`, `restoreStoreAt`, `restoreResource`, `replay`, `replayDeadLetters`
- **Pluggable channels** — O(1) Map memory, localStorage, sessionStorage, composite, custom storage with compact JSON serialization

</td>
<td width="50%" valign="top">

### Store Composition & DevTools

- **Multi-source & single-source composition** — `.deriveFrom()`, `.mirror()`, `.mirrorSelf()`, `.derive()`, `.deriveSelf()`, `.mirrorKeyed()`
- **Imperative helpers** — `mirrorKey`, `deriveKey`, `deriveFrom`, `collectKeyed` (with `syncInitial` & auto `DestroyRef`)
- **`@flurryx/devtools`** — 1-line `connectReduxDevTools()` bridge, multi-store `createStoreDevtools()`, `diffSnapshots()`, and JSON session export

</td>
</tr>
</table>

---

## Table of Contents

- [What It Looks Like](#what-it-looks-like)
- [Why flurryx?](#why-flurryx)
- [In Action](#in-action)
- [Feature Summary](#feature-summary)
- [Packages](#packages)
- [How to Install](#how-to-install)
- [Getting Started](#getting-started)
- [How to Use](#how-to-use)
  - [ResourceState](#resourcestate)
  - [Store API](#store-api)
  - [Store Creation Styles](#store-creation-styles)
  - [Store Options, Scoping & SSR](#store-options-scoping--ssr)
  - [Fine-Grained Selectors](#fine-grained-selectors)
  - [Functional Loaders (createLoader & createKeyedLoader)](#functional-loaders-createloader--createkeyedloader)
  - [Optimistic Updates](#optimistic-updates)
  - [syncToStore](#synctostore)
  - [syncToKeyedStore](#synctokeyedstore)
  - [@SkipIfCached](#skipifcached)
  - [@Loading](#loading)
  - [Error Normalization](#error-normalization)
  - [Constants](#constants)
- [Keyed Resources](#keyed-resources)
- [Clearing Store Data](#clearing-store-data)
- [Message Queueing and History](#message-queueing-and-history)
  - [Message Lifecycle](#message-lifecycle)
  - [Message Types](#message-types)
  - [History and Time Travel](#history-and-time-travel)
  - [Message Replay](#message-replay)
  - [Dead-Letter Recovery](#dead-letter-recovery)
- [Message Channels & Hydration](#message-channels--hydration)
  - [Channel Types](#channel-types)
  - [Automatic Hydration & Migrations](#automatic-hydration--migrations)
  - [Built-in Serialization](#built-in-serialization)
- [Store Mirroring](#store-mirroring)
  - [Builder .mirror()](#builder-mirror)
  - [Builder .mirrorSelf()](#builder-mirrorself)
  - [Builder .derive()](#builder-derive)
  - [Builder .deriveSelf()](#builder-deriveself)
  - [Builder .deriveFrom()](#builder-derivefrom)
  - [Builder .mirrorKeyed()](#builder-mirrorkeyed)
  - [mirrorKey](#mirrorkey)
  - [deriveKey](#derivekey)
  - [deriveFrom](#derivefrom)
  - [collectKeyed](#collectkeyed)
- [DevTools (@flurryx/devtools)](#devtools-flurryxdevtools)
  - [Redux DevTools Extension Bridge](#redux-devtools-extension-bridge)
  - [Multi-Store Inspector & Snapshot Diffing](#multi-store-inspector--snapshot-diffing)
- [AI Coding](#ai-coding)
- [Design Decisions](#design-decisions)
- [Contributing](#contributing)
- [License](#license)

---

## Packages

| Package             | Purpose                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `flurryx`           | The umbrella package. Import the full toolkit (`core`, `store`, `rx`) from a single entry point.                    |
| `@flurryx/core`     | Shared types (`ResourceState`, `KeyedResourceData`), keyed resource helpers, and cache constants.                   |
| `@flurryx/store`    | Signal-backed stores, fine-grained selectors, SSR registry, hydration, composition, and replay/history control.     |
| `@flurryx/rx`       | Functional SWR loaders, optimistic updates with rollback, RxJS bridge operators, decorators, and error normalizers. |
| `@flurryx/devtools` | Chrome Redux DevTools Extension bridge, multi-store reactive inspector, snapshot diffing, and session export.       |

---

## How to Install

```bash
npm install flurryx
```

Optional DevTools package (Redux DevTools Extension bridge + inspector controller):

```bash
npm install @flurryx/devtools
```

The `flurryx` package re-exports everything from `@flurryx/core`, `@flurryx/store`, and `@flurryx/rx`, so every runtime import comes from a single place:

```typescript
import {
  Store,
  createLoader,
  createKeyedLoader,
  optimisticUpdate,
  optimisticKeyedUpdate,
  selectResource,
  selectKeyed,
  syncToStore,
} from "flurryx";
import type { ResourceState, KeyedResourceData } from "flurryx";
```

For the Angular HTTP error normalizer (optional — keeps `@angular/common/http` out of your bundle unless you need it):

```typescript
import { httpErrorNormalizer } from "flurryx/http";
```

**Peer dependencies** (you likely already have these):

| Peer              | Version                           |
| ----------------- | --------------------------------- |
| `@angular/core`   | `>=17`                            |
| `rxjs`            | `>=7`                             |
| `@angular/common` | optional, only for `flurryx/http` |

> **Note:** `experimentalDecorators` is **not** required when using `createLoader` / `createKeyedLoader`. You only need `"experimentalDecorators": true` in `tsconfig.json` if you opt into the legacy `@SkipIfCached` or `@Loading` decorators.

<details>
<summary>Individual packages</summary>

If you prefer granular control over your dependency tree, the internal packages are published independently:

```
@flurryx/core      →  Types, models, utilities                   (0 runtime deps)
@flurryx/store     →  Stores, selectors, history, SSR registry   (peer: @angular/core >=17)
@flurryx/rx        →  Loaders, optimistic updates, operators     (peer: rxjs >=7, @angular/core >=17)
@flurryx/devtools  →  Redux DevTools bridge & inspector          (peer: @angular/core >=17)
```

```bash
npm install @flurryx/core @flurryx/store @flurryx/rx @flurryx/devtools
```

```
@flurryx/core  ←── @flurryx/store  ←── @flurryx/devtools
                        ↑
                   @flurryx/rx
```

</details>

---

## Getting Started

### Step 1 — Define your store

Define a TypeScript interface mapping slot names to their data types, then pass it to the `Store` builder:

```typescript
import { Store } from "flurryx";
import type { KeyedResourceData } from "flurryx";

interface ProductStoreConfig {
  LIST: Product[];
  DETAIL: KeyedResourceData<string, Product>;
}

export const ProductStore = Store.for<ProductStoreConfig>().build({
  maxHistory: 50,
});
```

That's it. The interface is type-only — zero runtime cost. The builder returns an `InjectionToken` with `providedIn: 'root'` by default (or `providedIn: null` for component/route scoping). Every call to `store.get('LIST')` returns `Signal<ResourceState<Product[]>>`, and invalid keys or mismatched types are caught at compile time.

### Step 2 — Create a facade

The facade owns the store and exposes functional loaders (or fine-grained signal views) + mutation methods.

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

### Step 3 — Use in your component

```typescript
@Component({
  template: `
    @if (products.isLoading()) {
      <spinner />
    }
    @if (products.isRefreshing()) {
      <refresh-badge />
    }
    @if (products.isError()) {
      <error-banner [errors]="products.errors()" />
    }
    @for (product of products.data() ?? []; track product.id) {
      <product-card [product]="product" />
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

The component reads fine-grained signals directly. No `async` pipe, no `subscribe`, no `OnDestroy` cleanup, and no `experimentalDecorators` required.

---

## How to Use

### ResourceState

The fundamental unit of state. Every store slot holds one:

```typescript
interface ResourceState<T> {
  isLoading?: boolean;
  isRefreshing?: boolean;
  data?: T;
  status?: "Success" | "Error";
  errors?: Array<{ code: string; message: string }>;
}
```

A slot starts as `{ data: undefined, isLoading: false, status: undefined, errors: undefined }` and transitions through a predictable lifecycle:

```
  ┌─────────┐   startLoading   ┌───────────┐   next    ┌─────────┐  startRefreshing  ┌────────────┐
  │  IDLE   │ ───────────────→ │  LOADING  │ ────────→ │ SUCCESS │ ────────────────→ │ REFRESHING │
  └─────────┘                  └───────────┘           └─────────┘ ←───── next ───── └────────────┘
                                     │
                                     │ error
                                     ▼
                               ┌───────────┐
                               │   ERROR   │
                               └───────────┘
```

- `isLoading` represents an initial / blocking load.
- `isRefreshing` represents a Stale-While-Revalidate (SWR) background revalidation while existing `data` remains visible.

### Store API

The `Store` builder creates a store backed by `Signal<ResourceState>` per slot. Three creation styles are available:

```typescript
// 1. Interface-based (recommended) — type-safe with zero boilerplate
interface MyStoreConfig {
  USERS: User[];
  SELECTED: User;
}
export const MyStore = Store.for<MyStoreConfig>().build();

// 2. Fluent chaining — inline slot definitions
export const MyStore = Store.resource("USERS")
  .as<User[]>()
  .resource("SELECTED")
  .as<User>()
  .build();

// 3. Enum-constrained — validates keys against a runtime enum
export const MyStore = Store.for(MyStoreEnum)
  .resource("USERS")
  .as<User[]>()
  .resource("SELECTED")
  .as<User>()
  .build();
```

Once injected, the store exposes these methods and signals:

| Member                         | Description                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| `get(key)`                     | Returns the read-only `Signal<ResourceState<T>>` for a slot                                       |
| `select(key)`                  | Returns a fine-grained `ResourceView<T>` (`data`, `isLoading`, `isRefreshing`, `isSuccess`, `isError`, `status`, `errors`) |
| `selectKeyed(key, idOrSignal)` | Returns a fine-grained `KeyedEntityView<V>` for a static key or reactive signal/getter            |
| `update(key, partial, opts?)`  | Merges partial state (immutable spread); optional `{ deadLetter }` metadata                       |
| `clear(key)`                   | Resets a slot to its initial empty state                                                          |
| `clearAll()`                   | Resets every slot                                                                                 |
| `startLoading(key)`            | Sets `isLoading: true`, clears `status` and `errors`                                              |
| `stopLoading(key)`             | Sets `isLoading: false` (and `isRefreshing: false` if set) without clearing `status` or `errors`  |
| `startRefreshing(key)`         | Sets `isRefreshing: true` while keeping existing `data` intact (SWR)                              |
| `onUpdate(key, callback)`      | Registers a listener fired after state changes. Returns an unsubscribe function                   |
| `history`                      | Reactive `Signal<readonly StoreHistoryEntry[]>`                                                   |
| `messages`                     | Reactive `Signal<readonly StoreMessageRecord[]>`                                                  |
| `currentIndex`                 | Reactive `Signal<number>`                                                                         |
| `keys`                         | Reactive `Signal<readonly StoreKey[]>`                                                            |

**Keyed methods** (for `KeyedResourceData` slots):

| Method                                     | Description                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| `updateKeyedOne(key, resourceKey, entity)` | Merges one entity into a keyed slot                                       |
| `clearKeyedOne(key, resourceKey)`          | Removes one entity from a keyed slot                                      |
| `startKeyedLoading(key, resourceKey)`      | Sets `isLoading: true` for a single resource key                          |
| `startKeyedRefreshing(key, resourceKey)`   | Sets `isRefreshing: true` for a single resource key while keeping its data |

> Update hooks are stored in a `WeakMap` keyed by store instance, so garbage collection works naturally across multiple store lifetimes.

#### Read-only signals

`get(key)` returns a **read-only `Signal`**, not a `WritableSignal`. Consumers can read state but cannot mutate it directly — all writes must go through the store's own methods (`update`, `clear`, `startLoading`, …). This enforces strict encapsulation: the store is the single owner of its state, and external code can only observe it.

### Store Creation Styles

#### Interface-based: `Store.for<Config>().build()`

The recommended approach. Define a TypeScript interface where keys are slot names and values are the data types:

```typescript
import { Store } from "flurryx";

interface ChatStoreConfig {
  SESSIONS: ChatSession[];
  CURRENT_SESSION: ChatSession;
  MESSAGES: ChatMessage[];
}

export const ChatStore = Store.for<ChatStoreConfig>().build();
```

The generic argument is type-only — there is no runtime enum or config object. Under the hood, the store lazily creates signals on first access, so un-accessed keys have zero overhead.

Type safety is fully enforced:

```typescript
const store = inject(ChatStore);

store.get("SESSIONS"); // Signal<ResourceState<ChatSession[]>>
store.update("SESSIONS", { data: [session] }); // ✅ type-checked
store.update("SESSIONS", { data: 42 }); // ❌ TS error — number is not ChatSession[]
store.get("INVALID"); // ❌ TS error — key does not exist
```

#### Fluent chaining: `Store.resource().as<T>().build()`

Define slots inline without a separate interface:

```typescript
export const ChatStore = Store.resource("SESSIONS")
  .as<ChatSession[]>()
  .resource("CURRENT_SESSION")
  .as<ChatSession>()
  .resource("MESSAGES")
  .as<ChatMessage[]>()
  .build();
```

#### Enum-constrained: `Store.for(enum).resource().as<T>().build()`

When you have a runtime enum (e.g. shared with backend code), pass it to `.for()` to ensure every key is accounted for:

```typescript
const ChatStoreEnum = {
  SESSIONS: "SESSIONS",
  CURRENT_SESSION: "CURRENT_SESSION",
  MESSAGES: "MESSAGES",
} as const;

export const ChatStore = Store.for(ChatStoreEnum)
  .resource("SESSIONS")
  .as<ChatSession[]>()
  .resource("CURRENT_SESSION")
  .as<ChatSession>()
  .resource("MESSAGES")
  .as<ChatMessage[]>()
  .build();
```

The builder only allows keys from the enum, and `.build()` is only available once all keys have been defined.

### Store Options, Scoping & SSR

`.build(options)` accepts runtime and Angular DI options:

| Option            | Default      | Description                                                                                             |
| ----------------- | ------------ | ------------------------------------------------------------------------------------------------------- |
| `providedIn`      | `'root'`     | Angular DI scope: `'root'`, `'any'`, `'platform'`, or `null` (provide manually via `provideStore()`)    |
| `maxHistory`      | unbounded    | Maximum number of history snapshots to retain (`>= 1`). Oldest snapshots are evicted and re-indexed     |
| `channel`         | in-memory    | Custom or persistent `StoreMessageChannel` (e.g. `localStorage`, `sessionStorage`, composite)           |
| `hydrate`         | `false`      | Automatically replay persisted channel messages on store creation (`true` or `{ enabled, version, migrate }`) |
| `registry`        | global       | Scoped `StoreRegistry` instance for SSR or per-injector tracking                                        |
| `isolateRegistry` | `false`      | When `true`, skips registering in the global fallback registry                                          |

**Component or route-scoped store (`providedIn: null` + `provideStore`):**

```typescript
import { Store, provideStore } from "flurryx";

export const CheckoutStore = Store.for<CheckoutStoreConfig>().build({
  providedIn: null,
  maxHistory: 20,
});

@Component({
  providers: [provideStore(CheckoutStore)],
})
export class CheckoutComponent {
  readonly store = inject(CheckoutStore);
}
```

**SSR-safe per-request store registry (`@angular/ssr`):**

Stores created inside Angular DI automatically register with `STORE_REGISTRY` when provided, keeping concurrent server requests isolated instead of sharing the module-level fallback registry:

```typescript
import { STORE_REGISTRY, provideStoreRegistry } from "flurryx";

// In app.config.server.ts (or per-request providers):
export const serverConfig = {
  providers: [provideStoreRegistry()],
};

// Clear only the current SSR request's stores (never crosses into other requests):
inject(STORE_REGISTRY).clearAll();
```

### Fine-Grained Selectors

Instead of declaring repetitive `computed()` properties for every slot, use `store.select(key)` / `selectResource(store, key)` and `store.selectKeyed(key, idOrSignal)` / `selectKeyed(store, key, idOrSignal)`:

```typescript
// Non-keyed slot view
readonly products = this.store.select("LIST");
// products.state(), products.data(), products.isLoading(), products.isRefreshing(),
// products.isSuccess(), products.isError(), products.status(), products.errors()

// Keyed entity view — accepts a static ID OR a reactive Signal/getter (e.g. input())
readonly productId = input.required<string>();
readonly product = this.store.selectKeyed("DETAIL", this.productId);
// product.entity(), product.isLoading(), product.isRefreshing(),
// product.isSuccess(), product.isError(), product.status(), product.errors()
```

Each property is an independent `computed()` signal. With `selectKeyed`, updates to unrelated entity IDs do not re-trigger downstream bindings for unchanged values.

### Functional Loaders (`createLoader` & `createKeyedLoader`)

`createLoader` and `createKeyedLoader` are the recommended way to wire async reads in new code. They replace `@SkipIfCached` + `@Loading` + `syncToStore` with zero `experimentalDecorators`, built-in Stale-While-Revalidate (`isRefreshing`), concurrency cancellation, and automatic error handling.

```typescript
import { createLoader, createKeyedLoader } from "flurryx";
import { httpErrorNormalizer } from "flurryx/http";

readonly listLoader = createLoader(
  this.store,
  "LIST",
  (query = "") => this.http.get<Product[]>(`/api/products?q=${query}`),
  {
    cache: { staleTime: 30_000, ttl: 300_000 }, // SWR window + max TTL
    strategy: "switch",                         // 'switch' (default) | 'exhaust' | 'merge'
    errorNormalizer: httpErrorNormalizer,
    deadLetterCommand: (query) => ({ type: "products.list", payload: { query } }),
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
```

**How caching & SWR work:**

| Cache age                 | Behavior                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| `age < staleTime`         | Fresh cache hit — returns cached data immediately, no network request                     |
| `staleTime <= age < ttl`  | Stale-While-Revalidate — keeps cached data visible, sets `isRefreshing: true`, revalidates in background |
| `age >= ttl` (or no data) | Full cache miss — sets `isLoading: true` and fetches                                      |

**Loader handles:**

- `listLoader.load(...args)` — respects `cache` (`staleTime` / `ttl`) and `strategy`; safe to call fire-and-forget (`catchError: true` by default) or subscribe/await
- `listLoader.refresh(...args)` — forces revalidation, using `isRefreshing: true` if data is already present
- `listLoader.cancel()` — aborts any in-flight request and clears loading/refreshing flags
- `listLoader.invalidate()` — clears cache timestamps and resets the slot
- `listLoader.view` — fine-grained `ResourceView<T>` (`data`, `isLoading`, `isRefreshing`, `isSuccess`, `isError`, `status`, `errors`)
- `detailLoader.select(idOrSignal)` — fine-grained `KeyedEntityView<V>` per entity (supports static IDs or `input()` signals)
- `detailLoader.load(id, ...rest)` / `refresh(id, ...rest)` / `cancel(id?)` / `invalidate(id?)` — per-entity or all-keys control

### Optimistic Updates

Use `optimisticUpdate` and `optimisticKeyedUpdate` for instant UI updates with automatic **isolated rollback** on failure. Unlike `store.undo()`, rollback restores only the targeted slot or keyed entity so concurrent updates to other slots or sibling keys are preserved.

```typescript
import { optimisticUpdate, optimisticKeyedUpdate } from "flurryx";
import { httpErrorNormalizer } from "flurryx/http";

// Whole-slot optimistic update
const result = await optimisticUpdate(this.store, "LIST", {
  optimistic: (list = []) => [...list, tempProduct],
  request: () => this.http.post<Product>("/api/products", payload),
  mapResponse: (saved, optimisticList) =>
    optimisticList.map((p) => (p.id === tempProduct.id ? saved : p)),
  errorNormalizer: httpErrorNormalizer,
  deadLetterCommand: { type: "products.create", payload },
  onRollback: (error) => console.warn("Create failed, rolled back:", error),
});

if (result.committed) {
  console.log("Saved:", result.data);
}

// Per-entity optimistic update inside a keyed slot
await optimisticKeyedUpdate(this.store, "DETAIL", productId, {
  optimistic: (prev) => ({ ...prev!, price: newPrice }),
  request: () =>
    this.http.patch<Product>(`/api/products/${productId}`, { price: newPrice }),
  errorNormalizer: httpErrorNormalizer,
});
```

By default (`recordErrorOnRollback: true`), a failed request restores the previous data while recording `status: 'Error'` and normalized `errors` (plus optional dead-letter metadata). Set `recordErrorOnRollback: false` to restore the exact pre-optimistic `ResourceState` verbatim.

### syncToStore

RxJS pipeable operator that bridges an `Observable` to a store slot.

```typescript
this.http
  .get<Product[]>("/api/products")
  .pipe(syncToStore(this.store, "LIST"))
  .subscribe();
```

**What it does:**

- On `next` — writes `{ data, isLoading: false, status: 'Success', errors: undefined }`
- On `error` — writes `{ data: undefined, isLoading: false, status: 'Error', errors: [...] }`
- Completes after first emission by default (`take(1)`)

**Options:**

```typescript
syncToStore(store, key, {
  completeOnFirstEmission: true, // default: true — applies take(1)
  callbackAfterComplete: () => {}, // runs in finalize()
  errorNormalizer: myNormalizer, // default: defaultErrorNormalizer
});
```

### syncToKeyedStore

Same pattern, but targets a specific resource key within a `KeyedResourceData` slot:

```typescript
this.http
  .get<Invoice>(`/api/invoices/${id}`)
  .pipe(syncToKeyedStore(this.store, "ITEMS", id))
  .subscribe();
```

Only the targeted resource key is updated. Other keys in the same slot are untouched.

**`mapResponse`** — transform the API response before writing to the store:

```typescript
syncToKeyedStore(this.store, "ITEMS", id, {
  mapResponse: (response) => response.data,
});
```

### @SkipIfCached

> **Note:** For new code, prefer [`createLoader` / `createKeyedLoader`](#functional-loaders-createloader--createkeyedloader), which requires no `experimentalDecorators` and adds SWR + race-condition cancellation. `@SkipIfCached` and `@Loading` remain fully supported for decorator-based codebases.

Method decorator that skips execution when the store already has valid data.

```typescript
@SkipIfCached('LIST', (i) => i.store)
loadProducts() { /* only runs when cache is stale */ }
```

**Cache hit** (method skipped) when:

- `status === 'Success'` or `isLoading === true`
- Timeout has not expired (default: 5 minutes)
- Method arguments match (compared via `JSON.stringify`)

**Cache miss** (method executes) when:

- Initial state (no status, not loading)
- `status === 'Error'` (errors are never cached)
- Timeout expired
- Arguments changed

**Parameters:**

```typescript
@SkipIfCached(
  'LIST',                       // which store slot to check
  (instance) => instance.store, // how to get the store from `this`
  returnObservable?,            // false (default): void methods; true: returns Observable
  timeoutMs?                    // default: 300_000 (5 min). Use CACHE_NO_TIMEOUT for infinite
)
```

**Observable mode** (`returnObservable: true`):

- Cache hit returns `of(cachedData)` or coalesces onto the in-flight `Observable` via `shareReplay`
- Cache miss executes the method and wraps the result with inflight tracking

**Keyed resources**: When the first argument is a `string | number` and the store data is a `KeyedResourceData`, cache entries are tracked per resource key automatically.

### @Loading

Method decorator that calls `store.startLoading(key)` before the original method executes.

```typescript
@Loading('LIST', (i) => i.store)
loadProducts() { /* store.isLoading is already true when this runs */ }
```

**Keyed detection**: If the first argument is a `string | number` and the store has `startKeyedLoading`, it calls that instead for per-key loading state.

**Compose both decorators** for the common pattern:

```typescript
@SkipIfCached('LIST', (i) => i.store)
@Loading('LIST', (i) => i.store)
loadProducts() {
  this.http.get('/api/products')
    .pipe(syncToStore(this.store, 'LIST'))
    .subscribe();
}
```

Order matters: `@SkipIfCached` is outermost so it can short-circuit before `@Loading` sets the loading flag.

### Error Normalization

Operators accept a pluggable `errorNormalizer` instead of coupling to Angular's `HttpErrorResponse`:

```typescript
type ErrorNormalizer = (error: unknown) => ResourceErrors;
```

**`defaultErrorNormalizer`** (used by default) handles:

1. `{ error: { errors: [...] } }` — extracts the nested array
2. `{ status: number, message: string }` — wraps into `[{ code, message }]`
3. `Error` instances — wraps `error.message`
4. Anything else — `[{ code: 'UNKNOWN', message: String(error) }]`

**`httpErrorNormalizer`** — for Angular's `HttpErrorResponse`, available from a separate entry point to keep `@angular/common/http` out of your bundle unless you need it:

```typescript
import { httpErrorNormalizer } from "flurryx/http";

this.http
  .get("/api/data")
  .pipe(
    syncToStore(this.store, "DATA", {
      errorNormalizer: httpErrorNormalizer,
    }),
  )
  .subscribe();
```

**Custom normalizer** — implement your own for any backend error shape:

```typescript
const myNormalizer: ErrorNormalizer = (error) => {
  const typed = error as MyBackendError;
  return typed.details.map((d) => ({
    code: d.errorCode,
    message: d.userMessage,
  }));
};
```

### Constants

```typescript
import { CACHE_NO_TIMEOUT, DEFAULT_CACHE_TTL_MS } from "flurryx";

CACHE_NO_TIMEOUT; // Infinity — cache never expires
DEFAULT_CACHE_TTL_MS; // 300_000 (5 minutes)
```

---

## Keyed Resources

For data indexed by ID (user profiles, invoices, config entries), use `KeyedResourceData`:

```typescript
type KeyedResourceData<TKey extends string | number, TValue> = Partial<
  Record<TKey, ResourceState<TValue>>
>;
```

Each resource key holds its own `ResourceState<TValue>` with **independent** `data`, `isLoading`, `isRefreshing` (SWR), `status`, and `errors` tracking. The top-level `ResourceState.isLoading` / `isRefreshing` reflects whether _any_ key is currently loading or refreshing.

**Full example:**

```typescript
// Store
import { Store, createKeyedLoader } from "flurryx";
import type { KeyedResourceData } from "flurryx";

interface InvoiceStoreConfig {
  ITEMS: KeyedResourceData<string, Invoice>;
}

export const InvoiceStore = Store.for<InvoiceStoreConfig>().build();

// Facade
@Injectable({ providedIn: "root" })
export class InvoiceFacade {
  private readonly http = inject(HttpClient);
  private readonly store = inject(InvoiceStore);

  readonly invoiceLoader = createKeyedLoader(
    this.store,
    "ITEMS",
    (id: string) => this.http.get<Invoice>(`/api/invoices/${id}`),
    { cache: { staleTime: 30_000, ttl: 300_000 } }
  );
}

// Component — pass a static ID or reactive input() signal
@Component({ /* ... */ })
export class InvoiceDetailComponent {
  private readonly facade = inject(InvoiceFacade);
  readonly invoiceId = input.required<string>();
  // Option A: fine-grained view (entity(), isLoading(), isRefreshing(), errors())
  readonly invoice = this.facade.invoiceLoader.select(this.invoiceId);
  // Option B: direct per-key ResourceState signal via .for(idOrSignal)
  readonly invoiceState = this.facade.store.get("ITEMS").for(this.invoiceId);
}
```

You can also invalidate cached data without wiping visible UI state using `store.invalidateCacheFor("ITEMS")` or `store.invalidateCacheFor("ITEMS", "inv-123")`.

**Utilities:**

```typescript
import {
  createKeyedResourceData, // factory — returns empty {}
  isKeyedResourceData, // type guard
  isAnyKeyLoading, // (data: KeyedResourceData<K, V>) => boolean
  isAnyKeyRefreshing, // (data?: KeyedResourceData<K, V>) => boolean
} from "flurryx";
```

---

## Clearing Store Data

flurryx provides two levels of cache invalidation: **whole-slot clearing** and **per-key clearing** for keyed resources.

### Whole-slot clearing

Reset an entire store slot back to its initial empty state:

```typescript
const store = inject(ProductStore);

// Clear a single slot
store.clear("LIST");
// LIST is now { data: undefined, isLoading: false, status: undefined, errors: undefined }

// Clear every slot in the store
store.clearAll();

// Clear every tracked store instance in the app
clearAllStores();
```

This is the right choice when the slot holds a single value (e.g. `Product`, `User[]`).

For app-wide cache resets in browser apps (logout, tenant switching), use `clearAllStores()`. In SSR apps (`@angular/ssr`), prefer the request-scoped `STORE_REGISTRY` so concurrent requests stay isolated:

```typescript
import { clearAllStores, STORE_REGISTRY } from "flurryx";

// Browser global reset
clearAllStores();

// SSR-safe per-request reset (with provideStoreRegistry() in server providers)
inject(STORE_REGISTRY).clearAll();
```

### Per-key clearing for keyed resources

When a slot holds a `KeyedResourceData` (a map of entities indexed by ID), `clear('ITEMS')` wipes **every** cached entity. If you only need to invalidate one entry — for example after a delete or an edit — use `clearKeyedOne`:

```typescript
const store = inject(InvoiceStore);

// Remove only invoice "inv-42" from the cache.
// All other cached invoices remain untouched.
store.clearKeyedOne("ITEMS", "inv-42");
```

`clearKeyedOne` removes the entity, its loading flag, status, and errors for that single key, then recalculates the top-level `isLoading` based on the remaining keys.

**Facade example — delete an invoice and evict it from cache:**

```typescript
@Injectable({ providedIn: "root" })
export class InvoiceFacade {
  private readonly http = inject(HttpClient);
  readonly store = inject(InvoiceStore);

  deleteInvoice(id: string) {
    this.http.delete(`/api/invoices/${id}`).subscribe(() => {
      // Remove only this invoice from the keyed cache
      this.store.clearKeyedOne("ITEMS", id);
    });
  }
}
```

**Comparison:**

| Method                            | Scope                         | Use when                                    |
| --------------------------------- | ----------------------------- | ------------------------------------------- |
| `clear(key)`                      | Entire slot                   | Logging out, resetting a form, full refresh |
| `clearAll()`                      | Every slot in one store       | Reset one feature store                     |
| `clearAllStores()`                | Every tracked store instance  | Logout, tenant switch, full app cache reset |
| `clearKeyedOne(key, resourceKey)` | Single entity in a keyed slot | Deleting or invalidating one cached item    |

---

## Message Queueing and History

Every store mutation in flurryx is a **typed message** published to an internal broker channel. The broker is not a traditional async message queue — consumption is **synchronous** within the same JavaScript call stack. This means there are no race conditions, no ordering ambiguity, and no worker threads. The channel acts as a **transactional log** that enables message introspection, replay, undo/redo, and dead-letter recovery.

### Message Lifecycle

```
store.update('CUSTOMERS', { data: [...], status: 'Success' })
  │
  ▼
┌─────────────────────────────┐
│  Create typed StoreMessage  │   { type: 'update', key: 'CUSTOMERS', state: { ... } }
└──────────────┬──────────────┘
               ▼
┌─────────────────────────────┐
│  Publish to channel         │   Assigns stable numeric id, status = 'pending'
└──────────────┬──────────────┘
               ▼
┌─────────────────────────────┐
│  Consume (apply to signal)  │   Angular Signal updated, onUpdate hooks fired
└──────────┬──────────┬───────┘
           │          │
       success      failure
           │          │
           ▼          ▼
    ┌────────────┐  ┌──────────────┐
    │ Acknowledged│  │ Dead-letter  │   Tracked with error + attempt count
    └──────┬─────┘  └──────────────┘
           ▼
    ┌────────────┐
    │  Snapshot   │   Full store state captured for history
    └────────────┘
```

All of this happens **synchronously** in a single call. When `store.update()` returns, the message is already acknowledged, the signal is updated, and the snapshot is recorded.

### Message Types

Every store method produces one of these typed messages:

| Message type           | Produced by                         | Payload                        |
| ---------------------- | ----------------------------------- | ------------------------------ |
| `update`               | `update(key, partial)`              | `key`, `state` (partial merge) |
| `clear`                | `clear(key)`                        | `key`                          |
| `clearAll`             | `clearAll()`                        | _(none — affects all slots)_   |
| `startLoading`         | `startLoading(key)`                 | `key`                          |
| `stopLoading`          | `stopLoading(key)`                  | `key`                          |
| `startRefreshing`      | `startRefreshing(key)`              | `key`                          |
| `updateKeyedOne`       | `updateKeyedOne(key, rk, entity)`   | `key`, `resourceKey`, `entity` |
| `clearKeyedOne`        | `clearKeyedOne(key, rk)`            | `key`, `resourceKey`           |
| `startKeyedLoading`    | `startKeyedLoading(key, rk)`        | `key`, `resourceKey`           |
| `startKeyedRefreshing` | `startKeyedRefreshing(key, rk)`     | `key`, `resourceKey`           |

Messages are immutable and deep-cloned on publish to prevent external mutation.

### History and Time Travel

After every acknowledged message, flurryx captures a **full snapshot** of the store. The first entry (index `0`) is always the initial state captured when the store was created.

```typescript
const store = inject(ProductStore);

// Inspect the full history
const history = store.getHistory();
// [
//   { index: 0, id: null,  message: null, snapshot: { LIST: {...}, DETAIL: {...} } },
//   { index: 1, id: 1,     message: { type: 'startLoading', key: 'LIST' }, snapshot: {...} },
//   { index: 2, id: 2,     message: { type: 'update', key: 'LIST', ... }, snapshot: {...} },
// ]

// Filter history for a specific key
const listHistory = store.getHistory("LIST");

// Check current position
const currentIndex = store.getCurrentIndex(); // 2

// Jump to any recorded snapshot
store.restoreStoreAt(0); // restore initial state
store.restoreStoreAt(2); // jump back to latest

// Restore a single key without affecting others
store.restoreResource("LIST", 0); // restore only LIST to its state at snapshot 0
store.restoreResource("LIST"); // restore LIST to its state at the current index

// Step-by-step navigation
store.undo(); // move to previous snapshot — returns false if already at index 0
store.redo(); // move to next snapshot — returns false if already at latest
```

`restoreStoreAt`, `undo`, and `redo` restore snapshots only — they do **not** re-execute messages or create new history entries.

`restoreResource(key, index?)` restores a **single key** from a snapshot without affecting other keys. This is useful when viewing history filtered by key — you can restore `TASKS` to a previous state without losing `SELECTED_PROJECT`. Like `restoreStoreAt`, it does not create new history entries.

**Bounded history & reactive metadata signals:**

- Pass `maxHistory` to `.build({ maxHistory: 50 })` on long-lived or high-frequency stores so older snapshots are evicted and re-indexed automatically.
- Snapshot capture uses **O(1) structural sharing** — unchanged slots reuse their immutable snapshot reference instead of being re-cloned on every write.
- Stores expose reactive `history`, `messages`, `currentIndex`, and `keys` signals so UI inspectors and DevTools can observe changes without polling.

### Message Replay

Unlike time travel, **replay re-executes messages** through the full broker/consumer path. This creates new acknowledged history entries and can truncate future history if called after time travel.

```typescript
// Inspect all persisted messages
const messages = store.getMessages();
// [
//   { id: 1, message: {...}, status: 'acknowledged', attempts: 1, ... },
//   { id: 2, message: {...}, status: 'acknowledged', attempts: 1, ... },
// ]

// Filter messages for a specific key
const listMessages = store.getMessages("LIST");

// Re-execute a single message by its stable id
store.replay(1); // returns count of acknowledged messages (0 or 1)

// Re-execute multiple messages in the provided order
store.replay([1, 2, 3]); // returns count of acknowledged messages
```

**When to use replay vs. time travel:**

|                        | `restoreStoreAt` / `undo` / `redo`  | `restoreResource`                        | `replay`                                     |
| ---------------------- | ----------------------------------- | ---------------------------------------- | -------------------------------------------- |
| Mechanism              | Restores full snapshot              | Restores single key from snapshot        | Re-executes message(s) through broker        |
| Affects other keys     | Yes — entire store                  | No — only specified key                  | Depends on message                           |
| Creates new history    | No                                  | No                                       | Yes                                          |
| Fires `onUpdate` hooks | Yes                                 | Yes (for restored key only)              | Yes                                          |
| Use case               | Inspecting past state, undo/redo UX | Key-scoped time travel, devtools history | Deterministic state reconstruction, recovery |

### Dead-Letter Recovery

When a message fails broker acknowledgement, it is moved to the **dead-letter queue** instead of crashing the application. Dead letters track the error message and attempt count.

```typescript
// Inspect failed messages
const deadLetters = store.getDeadLetters();
// [
//   { id: 3, message: {...}, attempts: 1, error: 'Message was not acknowledged', failedAt: 1712... },
// ]

// Retry a single dead letter by its id
const recovered = store.replayDeadLetter(3); // true if acknowledged, false if failed again

// Retry all dead letters at once
const count = store.replayDeadLetters(); // returns number of newly acknowledged messages

// Retry a command-backed dead letter with an async resolver (e.g. re-run the HTTP request)
await store.replayDeadLetterCommand(3, async (entry) => {
  await retryApiCommand(entry.command);
  return { resolved: true, clear: true };
});
```

Successfully replayed dead letters are removed from the queue and produce new history entries. Failures remain with incremented attempt counts.

---

## Message Channels & Hydration

The message broker persists messages through a pluggable **channel** interface. The channel controls where messages are stored, how they are serialized, how many messages are retained (`maxMessages`), and how they survive (or don't survive) page refreshes.

### Channel Types

**In-memory** (default) — `Map`-backed with O(1) lookup and optional `maxMessages` eviction. Fast, zero serialization overhead, lost on page refresh.

```typescript
import { Store, createInMemoryStoreMessageChannel } from "flurryx";

// Default — unbounded in-memory channel
export const ProductStore = Store.for<ProductStoreConfig>().build();

// Bounded in-memory channel
export const BoundedStore = Store.for<ProductStoreConfig>().build({
  channel: createInMemoryStoreMessageChannel({ maxMessages: 200 }),
  maxHistory: 50,
});
```

**localStorage** — messages survive page refreshes and browser restarts. Same-origin only. Supports `maxMessages` and automatic O(log M) quota eviction on `QuotaExceededError`.

```typescript
import { Store, createLocalStorageStoreMessageChannel } from "flurryx";

export const ProductStore = Store.for<ProductStoreConfig>().build({
  channel: createLocalStorageStoreMessageChannel({
    storageKey: "product-store",
    maxMessages: 100,
  }),
});
```

**sessionStorage** — messages survive page refreshes but are lost when the tab closes.

```typescript
import { Store, createSessionStorageStoreMessageChannel } from "flurryx";

export const ProductStore = Store.for<ProductStoreConfig>().build({
  channel: createSessionStorageStoreMessageChannel({
    storageKey: "product-store-session",
    maxMessages: 100,
  }),
});
```

**Composite** — fan-out to multiple channels. The first channel is the primary (handles reads and id allocation); all channels receive writes.

```typescript
import {
  Store,
  createCompositeStoreMessageChannel,
  createInMemoryStoreMessageChannel,
  createLocalStorageStoreMessageChannel,
} from "flurryx";

export const ProductStore = Store.for<ProductStoreConfig>().build({
  channel: createCompositeStoreMessageChannel({
    channels: [
      createInMemoryStoreMessageChannel(), // primary — fast reads
      createLocalStorageStoreMessageChannel({
        // replica — persistent backup
        storageKey: "product-store-backup",
      }),
    ],
  }),
});
```

**Custom storage adapter** — bring your own `{ getItem, setItem, removeItem }` implementation (e.g. IndexedDB, a remote API, or an encrypted store).

```typescript
import { Store, createStorageStoreMessageChannel } from "flurryx";

export const ProductStore = Store.for<ProductStoreConfig>().build({
  channel: createStorageStoreMessageChannel({
    storage: myCustomAdapter,
    storageKey: "product-store",
    maxMessages: 100,
  }),
});
```

### Automatic Hydration & Migrations

Pass `hydrate: true` (or `{ enabled, version, migrate }`) alongside a persistent channel to automatically restore state and undo/redo history on store creation without re-publishing duplicate messages:

```typescript
import { Store, createLocalStorageStoreMessageChannel } from "flurryx";

export const SettingsStore = Store.for<SettingsStoreConfig>().build({
  channel: createLocalStorageStoreMessageChannel({
    storageKey: "app.settings",
    maxMessages: 100,
  }),
  maxHistory: 50,
  hydrate: {
    version: 2,
    migrate: (snapshot, persistedVersion) => {
      // Upgrade older snapshots before exposing them to consumers
      return snapshot;
    },
  },
});
```

### Built-in Serialization

Storage-backed channels use a compact native JSON serializer (~60% smaller than boxed payloads, with a raw-string parse cache and backward compatibility with legacy payloads) that automatically round-trips rich JavaScript types `JSON.stringify` would normally lose:

| Type        | Serialized as                                            |
| ----------- | -------------------------------------------------------- |
| `Date`      | `{ __flurryxType: 'date', value: '<ISO string>' }`       |
| `Map`       | `{ __flurryxType: 'map', entries: [[key, value], ...] }` |
| `Set`       | `{ __flurryxType: 'set', values: [...] }`                |
| `undefined` | `{ __flurryxType: 'undefined' }`                         |
| Primitives  | Pass through unchanged                                   |

This means your store state can contain `Date` objects, `Map`s, and `Set`s and they will round-trip correctly through `localStorage` or `sessionStorage` without manual conversion.

You can override serialization with custom `serialize` / `deserialize` hooks:

```typescript
createLocalStorageStoreMessageChannel({
  storageKey: "product-store",
  serialize: (state) => JSON.stringify(state),
  deserialize: (json) => JSON.parse(json),
});
```

The `cloneValue` utility used internally is also exported for your own deep-clone needs:

```typescript
import { cloneValue } from "flurryx";

const copy = cloneValue(original); // handles Date, Map, Set, circular refs
```

---

## Store Mirroring

When building session or aggregation stores that combine state from multiple feature stores, you typically need `onUpdate` listeners, cleanup arrays, and `DestroyRef` wiring. The `mirrorKey` and `collectKeyed` utilities reduce that to a single call.

```
+--------------------+                    +--------------------+
| Feature Store A    |                    |                    |
| (CUSTOMERS)        |-- mirrorKey ------>|                    |
+--------------------+                    |                    |
                                          |  Session Store     |
+--------------------+                    |  (aggregated)      |
| Feature Store B    |                    |                    |
| (ORDERS)           |-- mirrorKey ------>|  CUSTOMERS      +  |
+--------------------+                    |  ORDERS         +  |
                                          |  CUSTOMER_CACHE +  |
+--------------------+                    |  ORDER_CACHE    +  |
| Feature Store C    |                    |                    |
| (CUSTOMER_DETAIL)  |-- collectKeyed --->|                    |
+--------------------+                    |                    |
                                          |                    |
+--------------------+                    |                    |
| Feature Store D    |                    |                    |
| (ORDER_DETAIL)     |-- mirrorKeyed --->|                    |
+--------------------+                    +--------------------+
```

```typescript
import { Store, mirrorKey, deriveKey, collectKeyed } from "flurryx";
```

### Builder .mirror()

The simplest way to set up mirroring is directly in the store builder. Chain `.mirror()` to declare which source stores to mirror from — the wiring happens automatically when Angular creates the store.

```typescript
// Feature stores
interface CustomerStoreConfig {
  CUSTOMERS: Customer[];
}
export const CustomerStore = Store.for<CustomerStoreConfig>().build();

interface OrderStoreConfig {
  ORDERS: Order[];
}
export const OrderStore = Store.for<OrderStoreConfig>().build();
```

**Interface-based builder** (recommended):

```typescript
interface SessionStoreConfig {
  CUSTOMERS: Customer[];
  ORDERS: Order[];
}

export const SessionStore = Store.for<SessionStoreConfig>()
  .mirror(CustomerStore, "CUSTOMERS")
  .mirror(OrderStore, "ORDERS")
  .build();
```

**Fluent chaining:**

```typescript
export const SessionStore = Store.resource("CUSTOMERS")
  .as<Customer[]>()
  .resource("ORDERS")
  .as<Order[]>()
  .mirror(CustomerStore, "CUSTOMERS")
  .mirror(OrderStore, "ORDERS")
  .build();
```

**Enum-constrained:**

```typescript
const SessionEnum = { CUSTOMERS: "CUSTOMERS", ORDERS: "ORDERS" } as const;

export const SessionStore = Store.for(SessionEnum)
  .resource("CUSTOMERS")
  .as<Customer[]>()
  .resource("ORDERS")
  .as<Order[]>()
  .mirror(CustomerStore, "CUSTOMERS")
  .mirror(OrderStore, "ORDERS")
  .build();
```

**Different source and target keys:**

```typescript
export const SessionStore = Store.for<{ ARTICLES: Item[] }>()
  .mirror(ItemStore, "ITEMS", "ARTICLES")
  .build();
```

The builder calls `inject()` under the hood, so source stores are resolved through Angular's DI. Everything — data, loading, status, errors — is mirrored automatically. No manual cleanup needed; the mirrors live as long as the store.

### Builder .mirrorSelf()

Use `.mirrorSelf()` when one slot in a store should mirror another slot in the same store. It is useful for aliases, local snapshots, or secondary slots that should stay in sync with a primary slot without wiring `onUpdate` manually.

```typescript
interface SessionStoreConfig {
  CUSTOMER_DETAILS: Customer;
  CUSTOMER_SNAPSHOT: Customer;
}

export const SessionStore = Store.for<SessionStoreConfig>()
  .mirrorSelf("CUSTOMER_DETAILS", "CUSTOMER_SNAPSHOT")
  .build();
```

It mirrors the full resource state one way — `data`, `isLoading`, `status`, and `errors` all flow from the source key to the target key. The target key must be different from the source key.

Because it listens to updates on the built store itself, `.mirrorSelf()` also reacts when the source key is updated by another mirror:

```typescript
interface CustomerStoreConfig {
  CUSTOMERS: Customer[];
}

interface SessionStoreConfig {
  CUSTOMERS: Customer[];
  CUSTOMER_COPY: Customer[];
}

export const CustomerStore = Store.for<CustomerStoreConfig>().build();

export const SessionStore = Store.for<SessionStoreConfig>()
  .mirror(CustomerStore, "CUSTOMERS")
  .mirrorSelf("CUSTOMERS", "CUSTOMER_COPY")
  .build();
```

`.mirrorSelf()` is available on all builder styles. For fluent builders, declare both slots first, then chain `.mirrorSelf(sourceKey, targetKey)` before `.build()`.

### Builder .derive()

Use `.derive()` when the target slot should remain a first-class store resource, but its `data` should be computed from another store's slot. The target automatically mirrors the source slot's `isLoading`, `status`, and `errors`, while `mapData` computes the target `data`.

```typescript
interface CompanyStoreConfig {
  COMPANIES: Company[];
}

export const CompanyStore = Store.for<CompanyStoreConfig>().build();

interface InvalidConfigStoreConfig {
  ONLY_COMPANY: Company | null;
  SINGLE: boolean;
}

export const InvalidConfigStore = Store.for<InvalidConfigStoreConfig>()
  .derive(CompanyStore, "COMPANIES", "ONLY_COMPANY", {
    mapData: (companies) =>
      companies?.length === 1 ? (companies[0] ?? null) : null,
  })
  .derive(CompanyStore, "COMPANIES", "SINGLE", {
    mapData: (companies) => (companies?.length ?? 0) === 1,
  })
  .build();
```

Like builder mirroring, `.derive()` is available on all builder styles. Derived targets react to normal updates, loading transitions, and history restore operations.

### Builder .deriveSelf()

Use `.deriveSelf()` when the source of truth already lives in the same store and other slots should be derived from it.

```typescript
interface InvalidConfigStoreConfig {
  COMPANIES: Company[];
  ONLY_COMPANY: Company | null;
  SINGLE: boolean;
}

export const InvalidConfigStore = Store.for<InvalidConfigStoreConfig>()
  .deriveSelf("COMPANIES", "ONLY_COMPANY", {
    mapData: (companies) =>
      companies?.length === 1 ? (companies[0] ?? null) : null,
  })
  .deriveSelf("COMPANIES", "SINGLE", {
    mapData: (companies) => (companies?.length ?? 0) === 1,
  })
  .build();
```

This gives you store-native derived resources without moving the derived values into the facade layer.

### Builder .deriveFrom()

Combine multiple slots from one or more source stores into a single derived slot. Loading, refreshing, status, and errors are aggregated across all sources automatically, and `syncInitial: true` seeds the derived slot immediately on creation (with automatic `DestroyRef` cleanup in Angular DI):

```typescript
interface DashboardStoreConfig {
  FILTERED_TASKS: Task[];
}

export const DashboardStore = Store.for<DashboardStoreConfig>()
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

### Builder .mirrorKeyed()

When the source store holds a single-entity slot (e.g. `CUSTOMER_DETAILS: Customer`) and you want to accumulate those fetches into a `KeyedResourceData` cache on the target, use `.mirrorKeyed()`. It is the builder equivalent of [`collectKeyed`](#collectkeyed).

```typescript
// Feature store — fetches one customer at a time
interface CustomerStoreConfig {
  CUSTOMERS: Customer[];
  CUSTOMER_DETAILS: Customer;
}
export const CustomerStore = Store.for<CustomerStoreConfig>().build();
```

**Interface-based builder** (recommended):

```typescript
interface SessionStoreConfig {
  CUSTOMERS: Customer[];
  CUSTOMER_CACHE: KeyedResourceData<string, Customer>;
}

export const SessionStore = Store.for<SessionStoreConfig>()
  .mirror(CustomerStore, "CUSTOMERS")
  .mirrorKeyed(
    CustomerStore,
    "CUSTOMER_DETAILS",
    {
      extractId: (data) => data?.id,
    },
    "CUSTOMER_CACHE",
  )
  .build();
```

**Fluent chaining:**

```typescript
export const SessionStore = Store.resource("CUSTOMERS")
  .as<Customer[]>()
  .resource("CUSTOMER_CACHE")
  .as<KeyedResourceData<string, Customer>>()
  .mirror(CustomerStore, "CUSTOMERS")
  .mirrorKeyed(
    CustomerStore,
    "CUSTOMER_DETAILS",
    {
      extractId: (data) => data?.id,
    },
    "CUSTOMER_CACHE",
  )
  .build();
```

**Enum-constrained:**

```typescript
const SessionEnum = {
  CUSTOMERS: "CUSTOMERS",
  CUSTOMER_CACHE: "CUSTOMER_CACHE",
} as const;

export const SessionStore = Store.for(SessionEnum)
  .resource("CUSTOMERS")
  .as<Customer[]>()
  .resource("CUSTOMER_CACHE")
  .as<KeyedResourceData<string, Customer>>()
  .mirror(CustomerStore, "CUSTOMERS")
  .mirrorKeyed(
    CustomerStore,
    "CUSTOMER_DETAILS",
    {
      extractId: (data) => data?.id,
    },
    "CUSTOMER_CACHE",
  )
  .build();
```

**Same source and target key** — when the key names match, the last argument can be omitted:

```typescript
export const SessionStore = Store.for<{
  CUSTOMER_DETAILS: KeyedResourceData<string, Customer>;
}>()
  .mirrorKeyed(CustomerStore, "CUSTOMER_DETAILS", {
    extractId: (data) => data?.id,
  })
  .build();
```

Each entity fetched through the source slot is accumulated by ID into the target's `KeyedResourceData`. Loading, status, and errors are tracked per entity. When the source is cleared, the corresponding entity is removed from the cache.

### mirrorKey

Mirrors a resource key from one store to another. When the source updates, the target is updated with the same state.

```
+------------------+--------------------------------+------------------+
| CustomerStore    |          mirrorKey             | SessionStore     |
|                  |                                |                  |
| CUSTOMERS -------|--- onUpdate --> update ------->| CUSTOMERS        |
|                  |   (same key or different)      |                  |
| { data,          |                                | { data,          |
|   status,        |                                |   status,        |
|   isLoading }    |                                |   isLoading }    |
+------------------+--------------------------------+------------------+

source.update('CUSTOMERS', { data: [...], status: 'Success' })
     |
     '--> target is automatically updated with the same state
```

You wire it once. Every future update — data, loading, errors — flows automatically. Call the cleanup function or use `destroyRef` to stop.

```typescript
// Same key on both stores (default)
mirrorKey(customersStore, "CUSTOMERS", sessionStore);

// Different keys
mirrorKey(customersStore, "ITEMS", sessionStore, "ARTICLES");

// Manual cleanup
const cleanup = mirrorKey(customersStore, "CUSTOMERS", sessionStore);
cleanup(); // stop mirroring

// Auto-cleanup with Angular DestroyRef
mirrorKey(customersStore, "CUSTOMERS", sessionStore, { destroyRef });
mirrorKey(customersStore, "ITEMS", sessionStore, "ARTICLES", { destroyRef });
```

**Full example — session store that aggregates feature stores:**

For simple aggregation, prefer the [builder `.mirror()` approach](#builder-mirror). Use `mirrorKey` when you need imperative control — e.g. conditional mirroring, late setup, or `DestroyRef`-based cleanup:

```typescript
@Injectable({ providedIn: "root" })
export class SessionStore {
  private readonly customerStore = inject(CustomerStore);
  private readonly orderStore = inject(OrderStore);
  private readonly store = inject(Store.for<SessionStoreConfig>().build());
  private readonly destroyRef = inject(DestroyRef);

  readonly customers = this.store.get("CUSTOMERS");
  readonly orders = this.store.get("ORDERS");

  constructor() {
    mirrorKey(this.customerStore, "CUSTOMERS", this.store, {
      destroyRef: this.destroyRef,
    });
    mirrorKey(this.orderStore, "ORDERS", this.store, {
      destroyRef: this.destroyRef,
    });
  }
}
```

Everything — loading flags, data, status, errors — is mirrored automatically. No manual `onUpdate` + cleanup boilerplate.

### deriveKey

Derives one resource key from another while keeping the target as a real store slot. Unlike `mirrorKey`, the target `data` is computed through `mapData`, while `isLoading`, `status`, and `errors` are mirrored from the source.

```typescript
deriveKey(companyStore, "COMPANIES", invalidConfigStore, "SINGLE", {
  mapData: (companies) => (companies?.length ?? 0) === 1,
});

deriveKey(companyStore, "COMPANIES", invalidConfigStore, "ONLY_COMPANY", {
  mapData: (companies) =>
    companies?.length === 1 ? (companies[0] ?? null) : null,
});
```

Use `deriveKey` when you need imperative setup or manual cleanup. Prefer the builder `.derive()` and `.deriveSelf()` APIs when the wiring is static. All composition helpers (`mirrorKey`, `deriveKey`, `deriveFrom`, `collectKeyed`) support `{ syncInitial?: boolean, destroyRef? }` and auto-wire `DestroyRef` when called inside an Angular injection context.

### deriveFrom

Imperative multi-source derivation across arbitrary store instances:

```typescript
import { deriveFrom } from "flurryx";

const stop = deriveFrom(
  [
    [projectsStore, "SELECTED_PROJECT"],
    [tasksStore, "TASKS"],
  ] as const,
  dashboardStore,
  "FILTERED_TASKS",
  {
    mapData: ([project, tasks]) =>
      (tasks ?? []).filter((t) => !project || t.projectId === project.id),
    syncInitial: true,
    destroyRef,
  }
);
```

### collectKeyed

Accumulates single-entity fetches into a `KeyedResourceData` cache on a target store. Each time the source emits a successful entity, it is merged into the target's keyed map by a user-provided `extractId` function.

```
+--------------------+-----------------+--------------------------+
| CustomerStore      |  collectKeyed   | SessionStore             |
|                    |                 |                          |
| CUSTOMER_DETAILS   | extractId(data) | CUSTOMER_CACHE           |
| (one at a time)    | finds the key   | (KeyedResourceData)      |
+--------+-----------+-----------------+                          |
         |                             | entities:                |
         |  fetch("c1") -> Success     |   c1: { id, name }       |
         |  fetch("c2") -> Success     |   c2: { id, name }       |
         |  fetch("c3") -> Error       |                          |
         |                             | isLoading:               |
         |  clear() -> removes last    |   c1: false              |
         |              entity         |   c2: false              |
         |                             |                          |
         '---- accumulates ----------->| status:                  |
                                       |   c1: 'Success'          |
                                       |   c2: 'Success'          |
                                       |   c3: 'Error'            |
                                       |                          |
                                       | errors:                  |
                                       |   c3: [{ code, msg }]    |
                                       +--------------------------+
```

Each entity is tracked independently — its own loading flag, status, and errors. The source store fetches one entity at a time; `collectKeyed` builds up the full cache on the target.

```typescript
// Same key on both stores
collectKeyed(customerStore, "CUSTOMER_DETAILS", sessionStore, {
  extractId: (data) => data?.id,
  destroyRef,
});

// Different keys
collectKeyed(
  customerStore,
  "CUSTOMER_DETAILS",
  sessionStore,
  "CUSTOMER_CACHE",
  {
    extractId: (data) => data?.id,
    destroyRef,
  },
);
```

**What it does on each source update:**

| Source state                         | Action                                 |
| ------------------------------------ | -------------------------------------- |
| `status: 'Success'` + valid ID       | Merges entity into target's keyed data |
| `status: 'Error'` + valid ID         | Records per-key error and status       |
| `isLoading: true` + valid ID         | Sets per-key loading flag              |
| Data cleared (e.g. `source.clear()`) | Removes previous entity from target    |

**Full example — collect individual customer lookups into a cache:**

```typescript
// Feature store — fetches one customer at a time
interface CustomerStoreConfig {
  CUSTOMER_DETAILS: Customer;
}
export const CustomerStore = Store.for<CustomerStoreConfig>().build();

// Session store — accumulates all fetched customers
interface SessionStoreConfig {
  CUSTOMER_CACHE: KeyedResourceData<string, Customer>;
}

@Injectable({ providedIn: "root" })
export class SessionStore {
  private readonly customerStore = inject(CustomerStore);
  private readonly store = inject(Store.for<SessionStoreConfig>().build());
  private readonly destroyRef = inject(DestroyRef);

  readonly customerCache = this.store.get("CUSTOMER_CACHE");

  constructor() {
    collectKeyed(
      this.customerStore,
      "CUSTOMER_DETAILS",
      this.store,
      "CUSTOMER_CACHE",
      {
        extractId: (data) => data?.id,
        destroyRef: this.destroyRef,
      },
    );
  }

  // After loading customers "c1" and "c2", the cache contains:
  // {
  //   entities: { c1: Customer, c2: Customer },
  //   isLoading: { c1: false, c2: false },
  //   status: { c1: 'Success', c2: 'Success' },
  //   errors: {}
  // }
}
```

---

## DevTools (`@flurryx/devtools`)

Install the optional `@flurryx/devtools` package to connect stores to the Chrome Redux DevTools Extension or build a custom multi-store inspector panel:

```bash
npm install @flurryx/devtools
```

### Redux DevTools Extension Bridge

Connect any flurryx store in one line. Every mutation streams as a structured action (`[ProductStore] update: LIST`), and Redux DevTools time-travel (`JUMP_TO_ACTION`, `JUMP_TO_STATE`, `RESET`) drives `store.restoreStoreAt(...)` directly. It is a safe no-op in SSR or browsers without the extension installed.

```typescript
import { DestroyRef, inject } from "@angular/core";
import { connectReduxDevTools } from "@flurryx/devtools";

const handle = connectReduxDevTools(this.store, {
  name: "ProductStore",
  destroyRef: inject(DestroyRef),
});
```

### Multi-Store Inspector & Snapshot Diffing

Combine heterogeneous stores into a single reactive controller with timeline entries, dead-letter formatting, slot-level snapshot diffs, and JSON session export/import:

```typescript
import {
  createStoreDevtools,
  diffSnapshots,
  parseDevtoolsSession,
  formatDeadLetterDisplay,
} from "@flurryx/devtools";

const devtools = createStoreDevtools([
  { name: "Products", store: productStore },
  { name: "Cart", store: cartStore },
]);

// Reactive signals ready for an inspector component
devtools.timeline();       // DevtoolsTimelineEntry[]
devtools.deadLetters();    // DevtoolsDeadLetterItem[]
devtools.canUndo();        // boolean
devtools.canRedo();        // boolean
devtools.operationCount(); // number

// Time travel, replay, diff, and export
devtools.undo();
devtools.restoreAt(2);
devtools.replayDeadLetter(5);
const diffs = devtools.diffAt(2); // added | changed | removed | unchanged per slot
const json = devtools.exportSession();
const parsed = parseDevtoolsSession(json);
```

---

## AI Coding

flurryx ships a [`skills/flurryx/SKILL.md`](skills/flurryx/SKILL.md) file that teaches AI coding assistants the library's patterns and conventions. When loaded through a skill-aware harness, it helps generated stores, facades, services, and decorators follow flurryx conventions from the start.

### Set Up

For harnesses that support skill loading, install the skill using this directory layout:

```text
skills/
  flurryx/
    SKILL.md
```

- The harness should load the skill from `skills/flurryx/SKILL.md`
- Do not copy the skill instructions into `AGENTS.md`, `.claude/CLAUDE.md`, or similar agent prompt files
- Keep the skill as a dedicated loader entry so it remains reusable and versionable

If your tool is not skill-aware, you can still point it at `skills/flurryx/SKILL.md` as reference documentation.

### Why Use the Skill Loader

- Keeps flurryx guidance in one dedicated file
- Avoids bloating generic agent instruction files
- Makes the library conventions easy to install, update, and reuse across projects
- Preserves the harness-native loading model instead of relying on ad hoc prompt wiring

### What It Covers

- Store definition (interface-based, fluent, enum-constrained, scoped `providedIn: null` + `provideStore()`)
- Functional SWR loaders (`createLoader`, `createKeyedLoader`) with `staleTime`, `ttl`, and `strategy: 'switch' | 'exhaust' | 'merge'`
- Fine-grained selectors (`store.select`, `store.selectKeyed`, `selectResource`, `selectKeyed`)
- Optimistic mutations with automatic isolated rollback (`optimisticUpdate`, `optimisticKeyedUpdate`)
- Architecture-agnostic orchestration guidance (facade and service-led patterns)
- Legacy `@SkipIfCached` / `@Loading` rules and decorator ordering for existing codebases
- Keyed resources for per-entity caching and SWR (`isRefreshing`)
- Store composition (`mirror`, `mirrorSelf`, `derive`, `deriveSelf`, `deriveFrom`, `mirrorKeyed`)
- Persistent message channels, `maxHistory` / `maxMessages` bounds, and automatic `hydrate` + schema migrations
- SSR-safe request isolation (`STORE_REGISTRY`, `provideStoreRegistry()`)
- Time travel, replay, dead-letter recovery, and `@flurryx/devtools` (`connectReduxDevTools`, `createStoreDevtools`)
- Error normalization (default, HTTP, custom) and anti-patterns to avoid

The repository also includes an automated eval suite in `skills/flurryx/evals` that validates API grounding and TypeScript compilation against the live packages.

---

## Design Decisions

**Why signals instead of BehaviorSubject?**
Angular signals are synchronous, glitch-free, and template-native. They eliminate the need for `async` pipe, `shareReplay`, and manual unsubscription in components. RxJS stays in the service/facade layer where it belongs — for async operations.

**Why not NgRx / NGXS / Elf?**
Those are general-purpose state management libraries with actions, reducers, and effects. flurryx solves a narrower problem: the loading/refreshing/data/error lifecycle of async calls. If your needs are "fetch data, show loading or SWR refresh, apply optimistic updates, handle errors, cache results, and inspect history", flurryx is the right size.

**Why `Partial<Record>` instead of `Map` for keyed data?**
Plain objects work with Angular's change detection and signals out of the box. Maps require additional serialization. This also means zero migration friction.

**Do I need `experimentalDecorators`?**
No. `createLoader` and `createKeyedLoader` are plain TypeScript functions with full type inference, SWR, and concurrency strategies. Legacy `@SkipIfCached` and `@Loading` decorators remain supported for existing projects that already enable `experimentalDecorators: true`.

**Why a synchronous broker instead of an async message queue?**
JavaScript is single-threaded. Every store mutation — publish, consume, acknowledge, snapshot — completes in one synchronous call stack. This eliminates race conditions, ordering ambiguity, and the need for locks or semaphores. The broker is a transactional log, not a deferred queue: you get replay, undo/redo, and dead-letter recovery without async complexity.

**Why snapshot-based undo/redo instead of command replay?**
Replaying every message from the beginning is O(n) in the number of past mutations. Snapshot restoration is O(1) — jump to any point in history by restoring a pre-captured state object. Unchanged slots share immutable snapshot references in O(1), and `maxHistory` / `maxMessages` let you bound memory cleanly on high-frequency stores.

**Why pluggable message channels?**
Different apps have different persistence needs. A dev tool wants in-memory history that disappears on refresh. A form-heavy app wants `localStorage` so users don't lose drafts. An audit-sensitive workflow might want a composite channel that fans out to both memory and a remote API. The channel interface (`publish`, `getMessage`, `getMessages`, `saveMessage`) is intentionally minimal so custom adapters are easy to build.

**Why tsup instead of ng-packagr?**
flurryx contains no Angular components, templates, or directives — just TypeScript that calls `signal()` at runtime. Angular Package Format (APF) adds complexity without benefit here. tsup produces ESM + CJS + `.d.ts` in milliseconds.

---

## Contributing

```bash
git clone https://github.com/fmflurry/flurryx.git
cd flurryx
npm install
npm run build
npm run test
```

| Command                 | What it does                                     |
| ----------------------- | ------------------------------------------------ |
| `npm run build`         | Builds all packages (ESM + CJS + .d.ts) via tsup |
| `npm run test`          | Runs vitest across all packages                  |
| `npm run test:coverage` | Tests with v8 coverage report                    |
| `npm run typecheck`     | `tsc --noEmit` across all packages               |

Monorepo managed with **npm workspaces**. Versioning with [changesets](https://github.com/changesets/changesets).

---

## License

[MIT](LICENSE)
