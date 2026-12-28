import type { Signal } from "@angular/core";
import type { StoreMessageRecord } from "./store-channels";
import type { StoreDeadLetterMeta } from "./store-dead-letter";
import type {
  ResourceState,
  KeyedResourceData,
  KeyedResourceKey,
} from "@flurryx/core";
import type {
  StoreHistory,
  StoreHistoryEntry,
  StoreSnapshot,
} from "./store-replay";
import type { StoreMessageChannelOptions } from "./store-channels";
import type { StoreRegistry } from "./store-registry";
import type { KeyedEntityView, ResourceView } from "./selectors";

/**
 * Constraint type ensuring every key in a store data map holds a {@link ResourceState}.
 */
export type StoreDataShape<TData> = {
  [K in keyof TData]: ResourceState<unknown>;
};

/**
 * Extracts the string-typed keys from a store data map.
 */
export type StoreKey<TData> = keyof TData & string;

/** Extracts the value stored inside a store slot's `ResourceState<T>`. */
export type StoreResourceValue<
  TData extends StoreDataShape<TData>,
  K extends StoreKey<TData>
> = TData[K] extends ResourceState<infer TValue> ? TValue : never;

/** Narrows store keys whose `data` payload is a keyed resource map. */
export type KeyedStoreKey<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> = {
  [K in TKey]: StoreResourceValue<TData, K> extends KeyedResourceData<
    infer _TResourceKey,
    infer _TValue
  >
    ? K
    : never;
}[TKey];

/** Extracts the resource key type for a keyed store slot. */
export type KeyedResourceEntryKey<
  TData extends StoreDataShape<TData>,
  K extends KeyedStoreKey<TData>
> = StoreResourceValue<TData, K> extends KeyedResourceData<
  infer TResourceKey,
  unknown
>
  ? TResourceKey
  : never;

/** Extracts the entity value type for a keyed store slot. */
export type KeyedResourceEntryValue<
  TData extends StoreDataShape<TData>,
  K extends KeyedStoreKey<TData>
> = StoreResourceValue<TData, K> extends KeyedResourceData<
  KeyedResourceKey,
  infer TValue
>
  ? TValue
  : never;

/** Accepts either a raw value or a reactive signal that yields that value. */
export type ValueOrSignal<T> = T | Signal<T>;

/** ResourceState returned for a single keyed entry. */
export type KeyedResourceState<
  TData extends StoreDataShape<TData>,
  K extends KeyedStoreKey<TData>
> = ResourceState<KeyedResourceEntryValue<TData, K>>;

/** Signal for a keyed store slot that also exposes `.for(...)` per-entry access. */
export type KeyedStoreSignal<
  TData extends StoreDataShape<TData>,
  K extends KeyedStoreKey<TData>
> = Signal<TData[K]> & {
  for(
    resourceKey: ValueOrSignal<KeyedResourceEntryKey<TData, K>>
  ): Signal<KeyedResourceState<TData, K>>;
};

/** Conditional signal type returned by `store.get(...)`. */
export type StoreSignal<
  TData extends StoreDataShape<TData>,
  K extends StoreKey<TData>
> = K extends KeyedStoreKey<TData>
  ? KeyedStoreSignal<TData, K>
  : Signal<TData[K]>;

/** Cache invalidation event emitted for a store slot. */
export interface StoreCacheInvalidateEvent<
  TData extends StoreDataShape<TData>,
  K extends StoreKey<TData>
> {
  readonly key: K;
  readonly resourceKey: KeyedResourceKey | undefined;
}

/**
 * Phantom-typed marker for a store resource slot.
 * Carries type information at compile time with zero runtime cost.
 */
export interface ResourceDef<T> {
  readonly __phantom: T;
}

/**
 * Configuration object for createStore().
 * Keys become store keys, values are ResourceDef<T> markers.
 */
export type StoreConfig = Record<string, ResourceDef<unknown>>;

/**
 * Infers an identity enum type from a StoreConfig.
 * e.g. { customers: resource<Customer[]>() } -> { customers: 'customers' }
 */
export type InferEnum<TConfig extends StoreConfig> = {
  readonly [K in keyof TConfig & string]: K;
};

/**
 * Infers the data map from a StoreConfig.
 * e.g. { customers: resource<Customer[]>() } -> { customers: ResourceState<Customer[]> }
 */
export type InferData<TConfig extends StoreConfig> = {
  [K in keyof TConfig & string]: ResourceState<
    TConfig[K] extends ResourceDef<infer T> ? T : never
  >;
};

/**
 * Maps a plain config interface to ResourceState-wrapped data.
 * e.g. { SESSIONS: ChatSession[] } -> { SESSIONS: ResourceState<ChatSession[]> }
 */
export type ConfigToData<TConfig extends object> = {
  [K in keyof TConfig & string]: ResourceState<TConfig[K]>;
};

/**
 * Automatic hydration configuration for persistent store message channels.
 */
export interface StoreHydrationOptions<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> {
  /** Whether automatic hydration on store creation is enabled. @default true */
  readonly enabled?: boolean;
  /** Optional schema version number for persisted state migrations. */
  readonly version?: number;
  /**
   * Optional migration function called after replaying persisted messages
   * so older snapshots can be upgraded to the latest schema before exposure.
   */
  readonly migrate?: (
    snapshot: StoreSnapshot<TData, TKey>,
    persistedVersion: number
  ) => StoreSnapshot<TData, TKey>;
}

/**
 * Optional runtime configuration for a store instance.
 *
 * The default channel is in-memory. Supply `channel` to persist broker messages
 * elsewhere, such as local storage, session storage, a composite channel, or a
 * custom provider.
 */
export interface StoreOptions<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> extends StoreMessageChannelOptions<TData, TKey> {
  /**
   * Optional maximum number of history snapshots to retain (must be >= 1).
   * When exceeded, the oldest snapshots are dropped and remaining entries are re-indexed.
   * Defaults to unbounded history.
   */
  readonly maxHistory?: number;
  /**
   * How many writes the store keeps in its history, and, with the default in-memory channel,
   * how many acknowledged records its message log keeps. Older entries are dropped, so `undo`,
   * `restoreStoreAt`, and `replay` reach only what is kept. `0` keeps no history and takes no
   * snapshot on writes. Defaults to unbounded.
   */
  readonly historyLimit?: number;
  /**
   * Automatically hydrate store state and history from acknowledged messages
   * already persisted in `channel` when the store is created.
   */
  readonly hydrate?: boolean | StoreHydrationOptions<TData>;
  /**
   * Optional scoped {@link StoreRegistry} for SSR-safe or per-injector store tracking.
   * When provided (or when `isolateRegistry` is true), the store is not registered in
   * the module-level fallback registry.
   */
  readonly registry?: StoreRegistry;
  /**
   * When `true`, skips registering this store in the global module-level fallback
   * registry (useful for strict SSR request isolation).
   */
  readonly isolateRegistry?: boolean;
}

/**
 * Options accepted by `.build(options)` on store builders.
 */
export interface StoreBuildOptions<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> extends StoreOptions<TData, TKey> {
  /**
   * Angular DI scope for the generated `InjectionToken`.
   * - `'root'` (default): singleton in the root injector.
   * - `'any'`: fresh instance per lazy-loaded injector.
   * - `'platform'`: shared across apps on the platform.
   * - `null`: not auto-provided; supply via `provideStore(MyStore)` in component/route `providers`.
   */
  readonly providedIn?: "root" | "platform" | "any" | null;
}

export interface StoreUpdateOptions {
  readonly deadLetter?: StoreDeadLetterMeta;
}

/**
 * Shared store interface implemented by both BaseStore and LazyStore.
 *
 * All store instances expose these methods regardless of how they were created
 * (interface-based, fluent, or enum-constrained builder).
 */
export interface IStore<TData extends StoreDataShape<TData>> {
  /** Returns a read-only `Signal` for the given slot (with `.for(id)` on keyed slots). */
  get<K extends StoreKey<TData>>(key: K): StoreSignal<TData, K>;
  /** Merges a partial state into the given slot (immutable spread). */
  update<K extends StoreKey<TData>>(
    key: K,
    newState: Partial<TData[K]>,
    options?: StoreUpdateOptions
  ): void;
  /** Resets a slot to its initial idle state (`{ data: undefined, isLoading: false, … }`). */
  clear<K extends StoreKey<TData>>(key: K): void;
  /** Resets every slot in this store. */
  clearAll(): void;
  /** Marks a slot as loading: sets `isLoading: true` and clears `status`/`errors`. Triggers `onUpdate`. */
  startLoading<K extends StoreKey<TData>>(key: K): void;
  /** Marks a slot as no longer loading: sets `isLoading: false`. Triggers `onUpdate`. */
  stopLoading<K extends StoreKey<TData>>(key: K): void;
  /** Marks a slot as revalidating in the background (SWR) while keeping existing `data` intact. */
  startRefreshing<K extends StoreKey<TData>>(key: K): void;
  /** Returns a fine-grained reactive {@link ResourceView} of computed signals for the given slot. */
  select<K extends StoreKey<TData>>(
    key: K
  ): ResourceView<StoreResourceValue<TData, K>>;
  /** Returns a fine-grained reactive {@link KeyedEntityView} for a single entity inside a keyed slot. */
  selectKeyed<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey:
      | KeyedResourceEntryKey<TData, K>
      | (() => KeyedResourceEntryKey<TData, K> | undefined)
  ): KeyedEntityView<KeyedResourceEntryValue<TData, K>>;
  /**
   * Re-executes previously published channel message id(s).
   *
   * Unlike `restoreStoreAt(...)`, replay goes back through the broker/consumer path,
   * so it can mutate the store again, truncate future history after time
   * travel, and record new acknowledged history entries.
   */
  replay: StoreHistory<TData>["replay"];
  /**
   * Restores the store to a previously recorded history index.
   *
   * This navigates snapshots only and does not re-run any message.
   */
  restoreStoreAt: StoreHistory<TData>["restoreStoreAt"];
  /**
   * Restores a single store key to its state at a specific history index.
   *
   * Unlike `restoreStoreAt(index)` which restores the full snapshot, this method
   * only restores the specified key while leaving other keys unaffected.
   * This is snapshot navigation only. It does not publish or acknowledge any
   * message and does not create a new history entry.
   *
   * @param key - The store key to restore.
   * @param index - Optional history index. Defaults to the current index.
   */
  restoreResource: StoreHistory<TData>["restoreResource"];
  /** Moves one step backward in the recorded snapshot history when possible. */
  undo: StoreHistory<TData>["undo"];
  /** Moves one step forward in the recorded snapshot history when possible. */
  redo: StoreHistory<TData>["redo"];
  /**
   * Returns a defensive copy of the recorded history.
   *
   * The first entry is always the initial snapshot captured when the store was created.
   */
  getHistory: StoreHistory<TData>["getHistory"];
  /**
   * Returns persisted broker message records from the configured channel.
   *
   * Use `getMessages(key)` to inspect only the messages that affected one store key.
   */
  getMessages: StoreHistory<TData>["getMessages"];
  /**
   * Returns messages that failed broker acknowledgement.
   *
   * These entries can be inspected for diagnostics and retried later.
   */
  getDeadLetters: StoreHistory<TData>["getDeadLetters"];
  /** Replays a single dead-letter message by dead-letter id. */
  replayDeadLetter: StoreHistory<TData>["replayDeadLetter"];
  /** Attempts to replay all current dead-letter messages once. */
  replayDeadLetters: StoreHistory<TData>["replayDeadLetters"];
  /** Resolves one dead-letter entry by rerunning its originating command. */
  replayDeadLetterCommand: StoreHistory<TData>["replayDeadLetterCommand"];
  /** Returns the currently restored snapshot index used by `restoreStoreAt`, `undo`, and `redo`. */
  getCurrentIndex: StoreHistory<TData>["getCurrentIndex"];
  /** Merges a single entity into a keyed slot and sets its status to `'Success'`. */
  updateKeyedOne<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceEntryKey<TData, K>,
    entity: KeyedResourceEntryValue<TData, K>
  ): void;
  /** Removes a single entity (and its loading/status/errors) from a keyed slot. */
  clearKeyedOne<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceEntryKey<TData, K>
  ): void;
  /** Marks a single entity within a keyed slot as loading. */
  startKeyedLoading<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceEntryKey<TData, K>
  ): void;
  /** Marks a single entity within a keyed slot as revalidating in the background (SWR). */
  startKeyedRefreshing<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceEntryKey<TData, K>
  ): void;
  /** Invalidates cached data for a whole store slot without clearing store state. */
  invalidateCacheFor<K extends StoreKey<TData>>(key: K): void;
  /** Invalidates cached data for one entity inside a keyed store slot without clearing store state. */
  invalidateCacheFor<K extends StoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceKey
  ): void;
  /**
   * Registers a callback invoked whenever the given slot changes.
   * @returns A cleanup function that removes the listener.
   */
  onUpdate<K extends StoreKey<TData>>(
    key: K,
    callback: (state: TData[K], previousState: TData[K]) => void
  ): () => void;
  /**
   * Registers a callback invoked whenever cache invalidation is requested for the given slot.
   * @returns A cleanup function that removes the listener.
   */
  onCacheInvalidate<K extends StoreKey<TData>>(
    key: K,
    callback: (event: StoreCacheInvalidateEvent<TData, K>) => void
  ): () => void;

  /** Reactive signal containing the full history entries. */
  readonly history: Signal<readonly StoreHistoryEntry<TData>[]>;
  /** Reactive signal containing all channel message records. */
  readonly messages: Signal<readonly StoreMessageRecord<TData>[]>;
  /** Reactive signal containing the current history index. */
  readonly currentIndex: Signal<number>;
  /** Reactive signal containing all registered store keys. */
  readonly keys: Signal<readonly StoreKey<TData>[]>;
}
