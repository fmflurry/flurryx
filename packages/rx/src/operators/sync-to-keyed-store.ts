import { defer, finalize, Observable, take, tap } from "rxjs";
import type {
  BaseStore,
  IStore,
  KeyedResourceEntryKey,
  KeyedResourceEntryValue,
  KeyedStoreKey,
  StoreDataShape,
} from "@flurryx/store";
import {
  createKeyedResourceData,
  isAnyKeyLoading,
  isAnyKeyRefreshing,
  type KeyedResourceData,
  type KeyedResourceKey,
  type ResourceState,
} from "@flurryx/core";
import {
  defaultErrorNormalizer,
  type ErrorNormalizer,
} from "../error/error-normalizer";
import { createDeadLetterMeta } from "../error/dead-letter-meta";
import type { SyncToStoreOptions } from "./sync-to-store";

interface SyncToKeyedStoreRuntimeStore {
  get(key: PropertyKey): () => ResourceState<unknown>;
  update(key: PropertyKey, newState: unknown, options?: unknown): void;
}

/**
 * Options for {@link syncToKeyedStore}.
 *
 * Extends {@link SyncToStoreOptions} with keyed-specific options.
 *
 * @template R - The raw response type from the Observable.
 * @template TValue - The entity type stored in the keyed slot.
 */
export interface SyncToKeyedStoreOptions<R, TValue> extends SyncToStoreOptions {
  /**
   * Transform the raw API response before writing it to the store.
   * Useful when the API envelope differs from the entity type.
   *
   * @default undefined (response is stored as-is)
   *
   * @example
   * ```ts
   * syncToKeyedStore(store, 'ITEMS', id, {
   *   mapResponse: (response) => response.data,
   * })
   * ```
   */
  mapResponse?: (response: R) => TValue;
  /**
   * Custom function to convert error objects into the normalized `ResourceErrors` shape.
   * @default defaultErrorNormalizer
   */
  errorNormalizer?: ErrorNormalizer;
}

type KeyedResourceRecord = Partial<
  Record<KeyedResourceKey, ResourceState<unknown>>
>;

function toKeyedResourceRecord(
  data: KeyedResourceData<KeyedResourceKey, unknown>
): KeyedResourceRecord {
  return data as unknown as KeyedResourceRecord;
}

function getKeyedData(
  syncStore: SyncToKeyedStoreRuntimeStore,
  storeKey: PropertyKey
): { state: ResourceState<unknown>; record: KeyedResourceRecord } {
  const storeSignal = syncStore.get(storeKey);
  const state = storeSignal();

  return {
    state,
    record: toKeyedResourceRecord(
      (state.data as KeyedResourceData<KeyedResourceKey, unknown> | undefined) ??
        createKeyedResourceData<KeyedResourceKey, unknown>()
    ),
  };
}

/**
 * Syncs an Observable result into a keyed `ResourceState` slot on a Flurryx store.
 *
 * Each emission is written under `resourceKey` inside the slot's keyed data map.
 * On success, that key is marked as `"Success"` and no longer loading. On error,
 * the key is marked as `"Error"` and receives normalized errors.
 *
 * Use `mapResponse` when the Observable emits an API envelope and only part of it
 * should be stored as the keyed entity value.
 *
 * By default, the operator completes after the first emission by applying `take(1)`.
 *
 * @template TEnum - Enum-like store keys used by `BaseStore`.
 * @template TData - Store data shape.
 * @template TStoreKey - Store key whose value is a keyed `ResourceState`.
 * @template TKey - Entity key inside the keyed resource map.
 * @template TValue - Entity type stored in the keyed slot.
 * @template R - Raw Observable emission type.
 * @param store - The target Flurryx store instance.
 * @param storeKey - The keyed resource slot to update.
 * @param resourceKey - The entity identifier inside the keyed slot.
 * @param options - Optional response mapping, completion, finalization, and error normalization behavior.
 * @returns An RxJS operator function that syncs source emissions into the keyed store slot.
 */
export function syncToKeyedStore<
  TEnum extends Record<string, string | number>,
  TData extends StoreDataShape<TData> & {
    [K in keyof TEnum]: ResourceState<unknown>;
  },
  TStoreKey extends KeyedStoreKey<TData>
>(
  store: BaseStore<TEnum, TData>,
  storeKey: TStoreKey,
  resourceKey: KeyedResourceEntryKey<TData, TStoreKey>,
  options?: SyncToStoreOptions & { mapResponse?: undefined }
): <R extends KeyedResourceEntryValue<TData, TStoreKey>>(
  source: Observable<R>
) => Observable<R>;

/** @inheritDoc */
export function syncToKeyedStore<
  TEnum extends Record<string, string | number>,
  TData extends StoreDataShape<TData> & {
    [K in keyof TEnum]: ResourceState<unknown>;
  },
  TStoreKey extends KeyedStoreKey<TData>,
  R
>(
  store: BaseStore<TEnum, TData>,
  storeKey: TStoreKey,
  resourceKey: KeyedResourceEntryKey<TData, TStoreKey>,
  options: SyncToKeyedStoreOptions<
    R,
    KeyedResourceEntryValue<TData, TStoreKey>
  > & {
    mapResponse: (response: R) => KeyedResourceEntryValue<TData, TStoreKey>;
  }
): (source: Observable<R>) => Observable<R>;

/** @inheritDoc */
export function syncToKeyedStore<
  TData extends StoreDataShape<TData>,
  TStoreKey extends KeyedStoreKey<TData>
>(
  store: IStore<TData>,
  storeKey: TStoreKey,
  resourceKey: KeyedResourceEntryKey<TData, TStoreKey>,
  options?: SyncToStoreOptions & { mapResponse?: undefined }
): <R extends KeyedResourceEntryValue<TData, TStoreKey>>(
  source: Observable<R>
) => Observable<R>;

/** @inheritDoc */
export function syncToKeyedStore<
  TData extends StoreDataShape<TData>,
  TStoreKey extends KeyedStoreKey<TData>,
  R
>(
  store: IStore<TData>,
  storeKey: TStoreKey,
  resourceKey: KeyedResourceEntryKey<TData, TStoreKey>,
  options: SyncToKeyedStoreOptions<
    R,
    KeyedResourceEntryValue<TData, TStoreKey>
  > & {
    mapResponse: (response: R) => KeyedResourceEntryValue<TData, TStoreKey>;
  }
): (source: Observable<R>) => Observable<R>;

export function syncToKeyedStore(
  store: unknown,
  storeKey: PropertyKey,
  resourceKey: KeyedResourceKey,
  options: SyncToKeyedStoreOptions<never, unknown> = {}
) {
  const {
    completeOnFirstEmission = true,
    callbackAfterComplete,
    mapResponse,
  } = options;
  const normalizeError = options.errorNormalizer ?? defaultErrorNormalizer;
  const syncStore = store as SyncToKeyedStoreRuntimeStore;

  return <R>(source: Observable<R>): Observable<R> =>
    defer(() => {
      const { record: currentData } = getKeyedData(syncStore, storeKey);
      const keyedLoadingData: KeyedResourceRecord = {
        ...currentData,
        [resourceKey]: {
          ...currentData[resourceKey],
          isLoading: true,
          status: undefined,
          errors: undefined,
        },
      };

      syncStore.update(storeKey, {
        data: keyedLoadingData as unknown as KeyedResourceData<
          KeyedResourceKey,
          unknown
        >,
        isLoading: true,
        status: undefined,
        errors: undefined,
      });

      let pipeline = source.pipe(
        tap({
          next: (response: R) => {
            const value = mapResponse ? mapResponse(response as never) : response;
            const { state, record: data } = getKeyedData(syncStore, storeKey);
            const prevEntry = data[resourceKey];

            const nextData: KeyedResourceRecord = {
              ...data,
              [resourceKey]: {
                data: value,
                isLoading: false,
                ...(prevEntry?.isRefreshing !== undefined
                  ? { isRefreshing: false }
                  : {}),
                status: "Success" as const,
                errors: undefined,
              },
            };

            const patch: Partial<ResourceState<unknown>> = {
              data: nextData as unknown as KeyedResourceData<
                KeyedResourceKey,
                unknown
              >,
              isLoading: isAnyKeyLoading(nextData),
              status: undefined,
              errors: undefined,
            };
            if (
              state.isRefreshing !== undefined ||
              prevEntry?.isRefreshing !== undefined
            ) {
              patch.isRefreshing = isAnyKeyRefreshing(nextData);
            }

            syncStore.update(storeKey, patch);
          },
          error: (error: unknown) => {
            const { state, record: data } = getKeyedData(syncStore, storeKey);
            const prevEntry = data[resourceKey];

            const nextData: KeyedResourceRecord = {
              ...data,
              [resourceKey]: {
                ...prevEntry,
                isLoading: false,
                ...(prevEntry?.isRefreshing !== undefined
                  ? { isRefreshing: false }
                  : {}),
                status: "Error" as const,
                errors: normalizeError(error),
              },
            };

            const patch: Partial<ResourceState<unknown>> = {
              data: nextData as unknown as KeyedResourceData<
                KeyedResourceKey,
                unknown
              >,
              isLoading: isAnyKeyLoading(nextData),
              status: undefined,
              errors: undefined,
            };
            if (
              state.isRefreshing !== undefined ||
              prevEntry?.isRefreshing !== undefined
            ) {
              patch.isRefreshing = isAnyKeyRefreshing(nextData);
            }

            syncStore.update(storeKey, patch, {
              deadLetter: createDeadLetterMeta(
                error,
                options.deadLetterCommand
              ),
            });
          },
        })
      );

      if (completeOnFirstEmission) {
        pipeline = pipeline.pipe(take(1));
      }

      if (callbackAfterComplete) {
        pipeline = pipeline.pipe(finalize(callbackAfterComplete));
      }

      return pipeline;
    });
}
