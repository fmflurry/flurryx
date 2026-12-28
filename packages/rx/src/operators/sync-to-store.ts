import { finalize, Observable, take, tap } from "rxjs";
import type {
  BaseStore,
  IStore,
  StoreDataShape,
  StoreDeadLetterCommand,
  StoreKey,
  StoreResourceValue,
} from "@flurryx/store";
import type { ResourceState } from "@flurryx/core";
import {
  defaultErrorNormalizer,
  type ErrorNormalizer,
} from "../error/error-normalizer";
import { createDeadLetterMeta } from "../error/dead-letter-meta";

/**
 * Options for {@link syncToStore}.
 */
export interface SyncToStoreOptions {
  /**
   * Whether to complete the Observable after the first emission (applies `take(1)`).
   * @default true
   */
  completeOnFirstEmission?: boolean;
  /**
   * Callback invoked in `finalize()` after the Observable completes or errors.
   * Useful for side effects like clearing another slot or navigating.
   * @default undefined
   */
  callbackAfterComplete?: () => void;
  /**
   * Custom function to convert error objects into the normalized `ResourceErrors` shape.
   * @default defaultErrorNormalizer
   */
  errorNormalizer?: ErrorNormalizer;
  /** Optional replayable command metadata attached to DLQ entries created from HTTP errors. */
  deadLetterCommand?: StoreDeadLetterCommand;
}

interface SyncToStoreRuntimeStore {
  update(key: PropertyKey, newState: unknown, options?: unknown): void;
}

/**
 * Syncs an Observable result into a `ResourceState` slot on a Flurryx store.
 *
 * On success, the target slot is updated with the emitted value, `status: "Success"`,
 * and `isLoading: false`. On error, the slot is updated with `status: "Error"`
 * and normalized errors.
 *
 * By default, the operator completes after the first emission by applying `take(1)`.
 *
 * @template TEnum - Enum-like store keys used by `BaseStore`.
 * @template TData - Store data shape.
 * @template K - Store key whose value is a `ResourceState`.
 * @param store - The target Flurryx store instance.
 * @param key - The resource slot to update.
 * @param options - Optional behavior for completion, finalization, and error normalization.
 * @returns An RxJS operator function that syncs source emissions into the store.
 *
 * @example
 * ```ts
 * this.api.getUsers().pipe(
 *   syncToStore(this.store, "USERS")
 * )
 * ```
 */
export function syncToStore<
  TEnum extends Record<string, string | number>,
  TData extends StoreDataShape<TData> & {
    [K in keyof TEnum]: ResourceState<unknown>;
  },
  K extends StoreKey<TData>
>(
  store: BaseStore<TEnum, TData>,
  key: K,
  options?: SyncToStoreOptions
): <R extends StoreResourceValue<TData, K>>(
  source: Observable<R>
) => Observable<R>;

/**
 * Syncs an Observable result into a `ResourceState` slot on a Flurryx store.
 *
 * On success, the target slot is updated with the emitted value, `status: "Success"`,
 * and `isLoading: false`. On error, the slot is updated with `status: "Error"`
 * and normalized errors.
 *
 * By default, the operator completes after the first emission by applying `take(1)`.
 *
 * @template TData - Store data shape.
 * @template K - Store key whose value is a `ResourceState`.
 * @param store - The target Flurryx store instance.
 * @param key - The resource slot to update.
 * @param options - Optional behavior for completion, finalization, and error normalization.
 * @returns An RxJS operator function that syncs source emissions into the store.
 */
export function syncToStore<
  TData extends StoreDataShape<TData>,
  K extends StoreKey<TData>
>(
  store: IStore<TData>,
  key: K,
  options?: SyncToStoreOptions
): <R extends StoreResourceValue<TData, K>>(
  source: Observable<R>
) => Observable<R>;

export function syncToStore(
  store: unknown,
  key: PropertyKey,
  options: SyncToStoreOptions = {}
) {
  const completeOnFirstEmission = options.completeOnFirstEmission ?? true;
  const normalizeError = options.errorNormalizer ?? defaultErrorNormalizer;
  const syncStore = store as SyncToStoreRuntimeStore;

  return <R>(source: Observable<R>) => {
    let pipeline = source.pipe(
      tap({
        next: (data: R) => {
          syncStore.update(key, {
            data,
            isLoading: false,
            isRefreshing: false,
            status: "Success",
            errors: undefined,
          });
        },
        error: (error: unknown) => {
          syncStore.update(key, {
            data: undefined,
            isLoading: false,
            isRefreshing: false,
            status: "Error",
            errors: normalizeError(error),
          }, {
            deadLetter: createDeadLetterMeta(error, options.deadLetterCommand),
          });
        },
      })
    );

    if (completeOnFirstEmission) {
      pipeline = pipeline.pipe(take(1));
    }

    if (options.callbackAfterComplete) {
      pipeline = pipeline.pipe(finalize(options.callbackAfterComplete));
    }

    return pipeline;
  };
}
