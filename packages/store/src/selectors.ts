import { computed, type Signal } from "@angular/core";
import type {
  KeyedResourceData,
  KeyedResourceKey,
  ResourceErrors,
  ResourceState,
  ResourceStatus,
} from "@flurryx/core";
import type {
  IStore,
  KeyedResourceEntryKey,
  KeyedResourceEntryValue,
  KeyedStoreKey,
  StoreDataShape,
  StoreKey,
  StoreResourceValue,
} from "./types";

/**
 * Fine-grained reactive view over a single store slot.
 *
 * Each property is an independent `Signal` computed from the underlying slot,
 * eliminating boilerplate `computed()` declarations in components.
 */
export interface ResourceView<T> {
  /** The full `ResourceState<T>` signal. */
  readonly state: Signal<ResourceState<T>>;
  /** The data payload, or `undefined` until loaded. */
  readonly data: Signal<T | undefined>;
  /** `true` while an initial/blocking load is in flight. */
  readonly isLoading: Signal<boolean>;
  /** `true` while a background SWR revalidation is in flight. */
  readonly isRefreshing: Signal<boolean>;
  /** `true` when `status === 'Success'`. */
  readonly isSuccess: Signal<boolean>;
  /** `true` when `status === 'Error'`. */
  readonly isError: Signal<boolean>;
  /** Current slot status (`'Success' | 'Error' | undefined`). */
  readonly status: Signal<ResourceStatus | undefined>;
  /** Normalized error array when in error state, otherwise `undefined`. */
  readonly errors: Signal<ResourceErrors | undefined>;
}

/**
 * Fine-grained reactive view over a single entity inside a keyed store slot.
 *
 * Each derived `Signal` tracks only the selected `resourceKey`, so updates to
 * unrelated entities in the same keyed slot do not trigger downstream recomputations
 * for unchanged values.
 */
export interface KeyedEntityView<TValue> {
  /** The entity value for the selected key, or `undefined`. */
  readonly entity: Signal<TValue | undefined>;
  /** `true` while this specific entity is loading. */
  readonly isLoading: Signal<boolean>;
  /** `true` while this specific entity is revalidating in the background (SWR). */
  readonly isRefreshing: Signal<boolean>;
  /** `true` when this entity's status is `'Success'`. */
  readonly isSuccess: Signal<boolean>;
  /** `true` when this entity's status is `'Error'`. */
  readonly isError: Signal<boolean>;
  /** Current status for this specific entity. */
  readonly status: Signal<ResourceStatus | undefined>;
  /** Normalized error array for this specific entity, or `undefined`. */
  readonly errors: Signal<ResourceErrors | undefined>;
}

/**
 * Creates a fine-grained {@link ResourceView} of reactive signals for a store slot.
 *
 * @example
 * ```ts
 * readonly tasks = selectResource(this.store, 'TASKS');
 * // In template: tasks.data(), tasks.isLoading(), tasks.isRefreshing(), tasks.isError()
 * ```
 */
export function selectResource<
  TData extends StoreDataShape<TData>,
  K extends StoreKey<TData>
>(
  store: IStore<TData>,
  key: K
): ResourceView<StoreResourceValue<TData, K>> {
  const state = store.get(key) as Signal<
    ResourceState<StoreResourceValue<TData, K>>
  >;

  return {
    state,
    data: computed(() => state().data),
    isLoading: computed(() => state().isLoading === true),
    isRefreshing: computed(() => state().isRefreshing === true),
    isSuccess: computed(() => state().status === "Success"),
    isError: computed(() => state().status === "Error"),
    status: computed(() => state().status),
    errors: computed(() => state().errors),
  };
}

/**
 * Creates a fine-grained {@link KeyedEntityView} for a single entity inside a keyed slot.
 *
 * Accepts either a static entity key or a reactive `Signal` / getter returning
 * the key (e.g. an Angular `input<string>()`), so the view automatically switches
 * entities when the selected ID changes.
 *
 * @example
 * ```ts
 * readonly task = selectKeyed(this.store, 'TASK_DETAIL', this.taskId);
 * // In template: task.entity(), task.isLoading(), task.isRefreshing(), task.errors()
 * ```
 */
export function selectKeyed<
  TData extends StoreDataShape<TData>,
  K extends KeyedStoreKey<TData>
>(
  store: IStore<TData>,
  key: K,
  resourceKey:
    | KeyedResourceEntryKey<TData, K>
    | (() => KeyedResourceEntryKey<TData, K> | undefined)
): KeyedEntityView<KeyedResourceEntryValue<TData, K>> {
  const state = store.get(key) as Signal<
    ResourceState<
      KeyedResourceData<
        KeyedResourceEntryKey<TData, K>,
        KeyedResourceEntryValue<TData, K>
      >
    >
  >;

  const resolveKey =
    typeof resourceKey === "function"
      ? (resourceKey as () => KeyedResourceEntryKey<TData, K> | undefined)
      : () => resourceKey;

  const getKeyed = ():
    | KeyedResourceData<
        KeyedResourceKey,
        KeyedResourceEntryValue<TData, K>
      >
    | undefined =>
    state().data as
      | KeyedResourceData<KeyedResourceKey, KeyedResourceEntryValue<TData, K>>
      | undefined;

  return {
    entity: computed(() => {
      const id = resolveKey();
      return id === undefined ? undefined : getKeyed()?.entities[id];
    }),
    isLoading: computed(() => {
      const id = resolveKey();
      return id === undefined ? false : getKeyed()?.isLoading[id] === true;
    }),
    isRefreshing: computed(() => {
      const id = resolveKey();
      return id === undefined ? false : getKeyed()?.isRefreshing?.[id] === true;
    }),
    isSuccess: computed(() => {
      const id = resolveKey();
      return id === undefined ? false : getKeyed()?.status[id] === "Success";
    }),
    isError: computed(() => {
      const id = resolveKey();
      return id === undefined ? false : getKeyed()?.status[id] === "Error";
    }),
    status: computed(() => {
      const id = resolveKey();
      return id === undefined ? undefined : getKeyed()?.status[id];
    }),
    errors: computed(() => {
      const id = resolveKey();
      return id === undefined ? undefined : getKeyed()?.errors[id];
    }),
  };
}
