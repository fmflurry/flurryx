import { firstValueFrom, Observable } from "rxjs";
import {
  createKeyedResourceData,
  isAnyKeyLoading,
  isAnyKeyRefreshing,
  type KeyedResourceData,
  type ResourceState,
} from "@flurryx/core";
import {
  cloneValue,
  type IStore,
  type KeyedResourceEntryKey,
  type KeyedResourceEntryValue,
  type KeyedStoreKey,
  type StoreDataShape,
  type StoreDeadLetterCommand,
  type StoreKey,
  type StoreResourceValue,
} from "@flurryx/store";
import {
  defaultErrorNormalizer,
  type ErrorNormalizer,
} from "../error/error-normalizer";
import { createDeadLetterMeta } from "../error/dead-letter-meta";

/**
 * Outcome returned by {@link optimisticUpdate} and {@link optimisticKeyedUpdate}.
 */
export type OptimisticUpdateResult<TValue> =
  | {
      readonly committed: true;
      readonly rolledBack: false;
      readonly data: TValue;
    }
  | {
      readonly committed: false;
      readonly rolledBack: true;
      readonly error: unknown;
    };

/**
 * Options for {@link optimisticUpdate}.
 */
export interface OptimisticUpdateOptions<TValue, TResponse = TValue> {
  /** Computes the immediate optimistic value written to the store before the request settles. */
  readonly optimistic: (currentData: TValue | undefined) => TValue;
  /** Async mutation (`Observable`, `Promise`, or factory returning one). */
  readonly request:
    | Observable<TResponse>
    | Promise<TResponse>
    | (() => Observable<TResponse> | Promise<TResponse>);
  /**
   * Maps the server response into the final committed value.
   * Defaults to using the response when defined, otherwise keeping the optimistic value.
   */
  readonly mapResponse?: (response: TResponse, optimisticData: TValue) => TValue;
  /**
   * When `true` (default), rollback restores the previous `data` while setting
   * `status: 'Error'` and normalized `errors`.
   * When `false`, rollback restores the exact pre-optimistic `ResourceState` verbatim.
   * @default true
   */
  readonly recordErrorOnRollback?: boolean;
  /** Custom error normalizer. @default defaultErrorNormalizer */
  readonly errorNormalizer?: ErrorNormalizer;
  /** Optional dead-letter command metadata attached when the mutation fails. */
  readonly deadLetterCommand?: StoreDeadLetterCommand;
  /** Optional callback fired when a mutation fails and rolls back. */
  readonly onRollback?: (
    error: unknown,
    previousState: ResourceState<TValue>
  ) => void;
}

async function resolveRequest<T>(
  request:
    | Observable<T>
    | Promise<T>
    | (() => Observable<T> | Promise<T>)
): Promise<T> {
  const source = typeof request === "function" ? request() : request;
  if (source instanceof Observable) {
    return firstValueFrom(source);
  }
  return source;
}

/**
 * Applies an optimistic update to a store slot immediately, runs the async mutation,
 * and either commits the server result or rolls back **only that slot** to its
 * pre-optimistic snapshot if the request fails.
 *
 * @example
 * ```ts
 * await optimisticUpdate(this.store, 'TASKS', {
 *   optimistic: (tasks = []) => [...tasks, tempTask],
 *   request: () => this.http.post<Task>('/api/tasks', payload),
 *   mapResponse: (created, optimisticList) =>
 *     optimisticList.map((t) => (t.id === tempTask.id ? created : t)),
 * });
 * ```
 */
export async function optimisticUpdate<
  TData extends StoreDataShape<TData>,
  K extends StoreKey<TData>,
  TResponse = StoreResourceValue<TData, K>
>(
  store: IStore<TData>,
  key: K,
  options: OptimisticUpdateOptions<StoreResourceValue<TData, K>, TResponse>
): Promise<OptimisticUpdateResult<StoreResourceValue<TData, K>>> {
  type TValue = StoreResourceValue<TData, K>;

  const normalizeError = options.errorNormalizer ?? defaultErrorNormalizer;
  const recordError = options.recordErrorOnRollback ?? true;

  const previousState = cloneValue(
    store.get(key)() as ResourceState<TValue>
  );
  const optimisticData = options.optimistic(previousState.data);

  // Apply optimistic state immediately
  store.update(key, {
    data: optimisticData,
    isLoading: false,
    isRefreshing: false,
    status: "Success",
    errors: undefined,
  } as Partial<TData[K]>);

  try {
    const response = await resolveRequest(options.request);
    const committedData = options.mapResponse
      ? options.mapResponse(response, optimisticData)
      : response !== undefined
        ? (response as unknown as TValue)
        : optimisticData;

    store.update(key, {
      data: committedData,
      isLoading: false,
      isRefreshing: false,
      status: "Success",
      errors: undefined,
    } as Partial<TData[K]>);

    return {
      committed: true,
      rolledBack: false,
      data: committedData,
    };
  } catch (error: unknown) {
    if (recordError) {
      store.update(
        key,
        {
          data: previousState.data,
          isLoading: false,
          isRefreshing: false,
          status: "Error",
          errors: normalizeError(error),
        } as Partial<TData[K]>,
        {
          deadLetter: createDeadLetterMeta(error, options.deadLetterCommand),
        }
      );
    } else {
      store.update(key, previousState as Partial<TData[K]>);
    }

    options.onRollback?.(error, previousState);

    return {
      committed: false,
      rolledBack: true,
      error,
    };
  }
}

/**
 * Applies an optimistic update to a **single entity** inside a keyed store slot,
 * committing the server response on success or rolling back only that entity on failure
 * without affecting concurrent updates to other entities.
 */
export async function optimisticKeyedUpdate<
  TData extends StoreDataShape<TData>,
  K extends KeyedStoreKey<TData>,
  TResponse = KeyedResourceEntryValue<TData, K>
>(
  store: IStore<TData>,
  key: K,
  resourceKey: KeyedResourceEntryKey<TData, K>,
  options: OptimisticUpdateOptions<
    KeyedResourceEntryValue<TData, K>,
    TResponse
  >
): Promise<OptimisticUpdateResult<KeyedResourceEntryValue<TData, K>>> {
  type TKey = KeyedResourceEntryKey<TData, K>;
  type TValue = KeyedResourceEntryValue<TData, K>;

  const normalizeError = options.errorNormalizer ?? defaultErrorNormalizer;
  const recordError = options.recordErrorOnRollback ?? true;

  const currentSlot = store.get(key)();
  const currentKeyed = currentSlot.data as
    | KeyedResourceData<TKey, TValue>
    | undefined;

  const hadPreviousEntity = Boolean(
    currentKeyed && resourceKey in currentKeyed.entities
  );
  const previousEntity = hadPreviousEntity
    ? cloneValue(currentKeyed!.entities[resourceKey])
    : undefined;
  const previousStatus = currentKeyed?.status[resourceKey];
  const previousErrors = currentKeyed?.errors[resourceKey]
    ? cloneValue(currentKeyed.errors[resourceKey])
    : undefined;

  const previousResourceState: ResourceState<TValue> = {
    data: previousEntity,
    isLoading: currentKeyed?.isLoading[resourceKey] ?? false,
    isRefreshing: currentKeyed?.isRefreshing?.[resourceKey],
    status: previousStatus,
    errors: previousErrors,
  };

  const optimisticEntity = options.optimistic(previousEntity);
  store.updateKeyedOne(key, resourceKey, optimisticEntity);

  try {
    const response = await resolveRequest(options.request);
    const committedEntity = options.mapResponse
      ? options.mapResponse(response, optimisticEntity)
      : response !== undefined
        ? (response as unknown as TValue)
        : optimisticEntity;

    store.updateKeyedOne(key, resourceKey, committedEntity);

    return {
      committed: true,
      rolledBack: false,
      data: committedEntity,
    };
  } catch (error: unknown) {
    const latestSlot = store.get(key)();
    const latestKeyed =
      (latestSlot.data as KeyedResourceData<TKey, TValue> | undefined) ??
      createKeyedResourceData<TKey, TValue>();

    const nextEntities = { ...latestKeyed.entities };
    if (hadPreviousEntity) {
      nextEntities[resourceKey] = previousEntity;
    } else {
      delete nextEntities[resourceKey];
    }

    const nextIsLoading = {
      ...latestKeyed.isLoading,
      [resourceKey]: false,
    } as Partial<Record<TKey, boolean>>;

    let nextIsRefreshing = latestKeyed.isRefreshing;
    if (nextIsRefreshing && resourceKey in nextIsRefreshing) {
      nextIsRefreshing = {
        ...nextIsRefreshing,
        [resourceKey]: false,
      };
    }

    const nextStatus = { ...latestKeyed.status };
    const nextErrors = { ...latestKeyed.errors };

    if (recordError) {
      nextStatus[resourceKey] = "Error";
      nextErrors[resourceKey] = normalizeError(error);
    } else {
      if (previousStatus !== undefined) {
        nextStatus[resourceKey] = previousStatus;
      } else {
        delete nextStatus[resourceKey];
      }
      if (previousErrors !== undefined) {
        nextErrors[resourceKey] = previousErrors;
      } else {
        delete nextErrors[resourceKey];
      }
    }

    const nextKeyed: KeyedResourceData<TKey, TValue> = {
      ...latestKeyed,
      entities: nextEntities,
      isLoading: nextIsLoading,
      ...(nextIsRefreshing ? { isRefreshing: nextIsRefreshing } : {}),
      status: nextStatus,
      errors: nextErrors,
    };

    const patch: Partial<ResourceState<unknown>> = {
      data: nextKeyed,
      isLoading: isAnyKeyLoading(nextIsLoading),
      status: undefined,
      errors: undefined,
    };
    if (
      nextIsRefreshing !== undefined ||
      latestSlot.isRefreshing !== undefined
    ) {
      patch.isRefreshing = isAnyKeyRefreshing(nextIsRefreshing);
    }

    store.update(
      key,
      patch as Partial<TData[K]>,
      recordError
        ? {
            deadLetter: createDeadLetterMeta(error, options.deadLetterCommand),
          }
        : undefined
    );

    options.onRollback?.(error, previousResourceState);

    return {
      committed: false,
      rolledBack: true,
      error,
    };
  }
}
