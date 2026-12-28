import {
  from,
  Observable,
  of,
  ReplaySubject,
  Subscription,
  take,
} from "rxjs";
import {
  CACHE_NO_TIMEOUT,
  createKeyedResourceData,
  DEFAULT_CACHE_TTL_MS,
  isAnyKeyLoading,
  isAnyKeyRefreshing,
  type KeyedResourceData,
  type KeyedResourceKey,
  type ResourceState,
} from "@flurryx/core";
import {
  selectKeyed,
  selectResource,
  type IStore,
  type KeyedEntityView,
  type KeyedResourceEntryKey,
  type KeyedResourceEntryValue,
  type KeyedStoreKey,
  type ResourceView,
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
 * Concurrency strategy for overlapping loader calls.
 *
 * - `'switch'` (default): cancels the previous in-flight request when a new call arrives (eliminates race conditions).
 * - `'exhaust'`: ignores new calls while an existing request is already in flight.
 * - `'merge'`: allows concurrent requests to run independently.
 */
export type LoaderStrategy = "switch" | "exhaust" | "merge";

/**
 * Cache and Stale-While-Revalidate (SWR) configuration for functional loaders.
 */
export interface LoaderCacheOptions {
  /**
   * Maximum cache lifetime in milliseconds before a full blocking reload (`isLoading: true`).
   * Use `CACHE_NO_TIMEOUT` for infinite cache.
   * @default DEFAULT_CACHE_TTL_MS
   */
  readonly ttl?: number;
  /**
   * Freshness window in milliseconds for Stale-While-Revalidate (SWR).
   * - `age < staleTime`: cache hit, no network request.
   * - `staleTime <= age < ttl`: serves cached data immediately AND revalidates in the background (`isRefreshing: true`).
   * - `age >= ttl`: full cache miss (`isLoading: true`).
   */
  readonly staleTime?: number;
}

/**
 * Options for {@link createLoader}.
 */
export interface CreateLoaderOptions<TArgs extends readonly unknown[]> {
  /**
   * Cache / SWR behavior. Pass `true` for default TTL (`DEFAULT_CACHE_TTL_MS`),
   * or an object with `{ ttl, staleTime }`. Omit or `false` to disable caching.
   */
  readonly cache?: boolean | LoaderCacheOptions;
  /**
   * Concurrency strategy when `load()` is called while a request is already in flight.
   * @default 'switch'
   */
  readonly strategy?: LoaderStrategy;
  /**
   * Whether to swallow errors on the returned Observable after syncing them to the store
   * (so fire-and-forget `loader.load()` never triggers unhandled RxJS errors).
   * @default true
   */
  readonly catchError?: boolean;
  /** Custom error normalizer. @default defaultErrorNormalizer */
  readonly errorNormalizer?: ErrorNormalizer;
  /** Optional dead-letter command metadata (static or derived from arguments). */
  readonly deadLetterCommand?:
    | StoreDeadLetterCommand
    | ((...args: TArgs) => StoreDeadLetterCommand);
  /** Callback invoked after the request finishes (success or error). */
  readonly callbackAfterComplete?: () => void;
  /** Optional clock override (for deterministic tests). @default Date.now */
  readonly clock?: () => number;
}

/**
 * Handle returned by {@link createLoader}.
 *
 * Replaces `@SkipIfCached` + `@Loading` + `syncToStore` without requiring
 * `experimentalDecorators`, public store exposure, or fragile decorator ordering.
 */
export interface StoreLoader<TValue, TArgs extends readonly unknown[]> {
  /** Fine-grained reactive signal view over the target slot. */
  readonly view: ResourceView<TValue>;
  /**
   * Executes the fetcher (respecting cache, SWR, and concurrency strategy)
   * and syncs the result into the store. Safe to call fire-and-forget OR to subscribe/await.
   */
  load(...args: TArgs): Observable<TValue>;
  /**
   * Forces a revalidation bypassing cache. Uses `isRefreshing: true` when data is
   * already present (SWR) or `isLoading: true` on initial load.
   */
  refresh(...args: TArgs): Observable<TValue>;
  /** Cancels any in-flight request and clears loading/refreshing flags. */
  cancel(): void;
  /** Clears cached timestamps and resets the store slot. */
  invalidate(): void;
}

/**
 * Handle returned by {@link createKeyedLoader}.
 */
export interface KeyedStoreLoader<
  TKey extends KeyedResourceKey,
  TValue,
  TRest extends readonly unknown[]
> {
  /** Returns a fine-grained reactive view for a single entity key or key signal. */
  select(
    resourceKey: TKey | (() => TKey | undefined)
  ): KeyedEntityView<TValue>;
  /** Executes the fetcher for `resourceKey` (with per-entity caching, SWR, and cancellation). */
  load(resourceKey: TKey, ...rest: TRest): Observable<TValue>;
  /** Forces a revalidation for `resourceKey`, using `isRefreshing` if cached. */
  refresh(resourceKey: TKey, ...rest: TRest): Observable<TValue>;
  /** Cancels an in-flight request for `resourceKey`, or all keys when omitted. */
  cancel(resourceKey?: TKey): void;
  /** Invalidates cache and clears `resourceKey` from the keyed slot (or all keys when omitted). */
  invalidate(resourceKey?: TKey): void;
}

function serializeKey(args: readonly unknown[]): string {
  if (args.length === 0) {
    return "[]";
  }
  try {
    return JSON.stringify(args);
  } catch {
    return String(args);
  }
}

function normalizeCacheOptions(
  cache: boolean | LoaderCacheOptions | undefined
): { ttl: number; staleTime?: number } | undefined {
  if (!cache) {
    return undefined;
  }
  if (cache === true) {
    return { ttl: DEFAULT_CACHE_TTL_MS };
  }
  return {
    ttl: cache.ttl ?? DEFAULT_CACHE_TTL_MS,
    staleTime: cache.staleTime,
  };
}

function toObservable<T>(input: Observable<T> | Promise<T>): Observable<T> {
  return input instanceof Observable ? input : from(input);
}

/**
 * Creates a type-safe, decorator-free functional loader bound to a store slot.
 *
 * Supports:
 * - Automatic loading & error normalization
 * - Race-condition cancellation (`strategy: 'switch' | 'exhaust' | 'merge'`)
 * - TTL caching + Stale-While-Revalidate (`cache: { staleTime, ttl }`) with `isRefreshing`
 * - Automatic cache invalidation via `store.invalidateCacheFor(key)`
 * - Zero `experimentalDecorators` required
 *
 * @example
 * ```ts
 * readonly tasksLoader = createLoader(
 *   this.store,
 *   'TASKS',
 *   () => this.http.get<Task[]>('/api/tasks'),
 *   { cache: { staleTime: 30_000, ttl: 300_000 }, strategy: 'switch' }
 * );
 * ```
 */
export function createLoader<
  TData extends StoreDataShape<TData>,
  K extends StoreKey<TData>,
  TArgs extends readonly unknown[] = []
>(
  store: IStore<TData>,
  key: K,
  fetcher: (
    ...args: TArgs
  ) =>
    | Observable<StoreResourceValue<TData, K>>
    | Promise<StoreResourceValue<TData, K>>,
  options: CreateLoaderOptions<TArgs> = {}
): StoreLoader<StoreResourceValue<TData, K>, TArgs> {
  type TValue = StoreResourceValue<TData, K>;

  const strategy = options.strategy ?? "switch";
  const swallowError = options.catchError ?? true;
  const normalizeError = options.errorNormalizer ?? defaultErrorNormalizer;
  const cacheConfig = normalizeCacheOptions(options.cache);
  const clock = options.clock ?? Date.now;
  const view = selectResource(store, key);

  let lastFetchedAt: number | undefined;
  let lastArgsKey: string | undefined;
  let activeSub: Subscription | undefined;
  let activeSubject: ReplaySubject<TValue> | undefined;
  let requestSeq = 0;

  // Hook into store.invalidateCacheFor(key) so cache entries are cleared without wiping store state.
  store.onCacheInvalidate?.(key, () => {
    lastFetchedAt = undefined;
    lastArgsKey = undefined;
  });

  function resolveCommand(args: TArgs): StoreDeadLetterCommand | undefined {
    const cmd = options.deadLetterCommand;
    if (!cmd) {
      return undefined;
    }
    return typeof cmd === "function" ? cmd(...args) : cmd;
  }

  function runFetch(
    args: TArgs,
    backgroundRefresh: boolean
  ): Observable<TValue> {
    const argsKey = serializeKey(args);

    if (
      strategy === "exhaust" &&
      activeSub &&
      !activeSub.closed &&
      activeSubject
    ) {
      return activeSubject.asObservable();
    }

    if (strategy === "switch" && activeSub && !activeSub.closed) {
      activeSub.unsubscribe();
      activeSubject?.complete();
    }

    const seq = ++requestSeq;
    const subject = new ReplaySubject<TValue>(1);
    activeSubject = subject;

    if (backgroundRefresh) {
      store.startRefreshing(key);
    } else {
      store.startLoading(key);
    }

    let sub: Subscription | undefined;
    let completed = false;
    sub = toObservable(fetcher(...args))
      .pipe(take(1))
      .subscribe({
        next: (data) => {
          if (strategy === "switch" && seq !== requestSeq) {
            return;
          }
          lastFetchedAt = clock();
          lastArgsKey = argsKey;
          store.update(key, {
            data,
            isLoading: false,
            isRefreshing: false,
            status: "Success",
            errors: undefined,
          } as Partial<TData[K]>);
          subject.next(data);
        },
        error: (error: unknown) => {
          completed = true;
          if (strategy === "switch" && seq !== requestSeq) {
            return;
          }
          lastFetchedAt = undefined;
          const prevData = backgroundRefresh ? store.get(key)().data : undefined;
          store.update(
            key,
            {
              data: prevData,
              isLoading: false,
              isRefreshing: false,
              status: "Error",
              errors: normalizeError(error),
            } as Partial<TData[K]>,
            {
              deadLetter: createDeadLetterMeta(error, resolveCommand(args)),
            }
          );
          if (swallowError) {
            subject.complete();
          } else {
            subject.error(error);
          }
          options.callbackAfterComplete?.();
        },
        complete: () => {
          completed = true;
          if (sub && activeSub === sub) {
            activeSub = undefined;
          }
          subject.complete();
          options.callbackAfterComplete?.();
        },
      });

    if (!completed) {
      activeSub = sub;
    }
    return subject.asObservable();
  }

  return {
    view,
    load(...args: TArgs): Observable<TValue> {
      const state = store.get(key)();
      const argsKey = serializeKey(args);

      if (
        cacheConfig &&
        lastArgsKey === argsKey &&
        lastFetchedAt !== undefined
      ) {
        const hasData = state.status === "Success" && state.data !== undefined;
        const age = clock() - lastFetchedAt;
        const isExpired =
          cacheConfig.ttl !== CACHE_NO_TIMEOUT && age >= cacheConfig.ttl;

        if (hasData && !isExpired) {
          const isStale =
            cacheConfig.staleTime !== undefined && age >= cacheConfig.staleTime;

          if (!isStale) {
            return of(state.data as TValue);
          }

          // Stale-While-Revalidate: trigger background refresh while returning cached data
          if (!state.isRefreshing) {
            runFetch(args, true);
          }
          return of(state.data as TValue);
        }
      }

      return runFetch(args, false);
    },
    refresh(...args: TArgs): Observable<TValue> {
      const state = store.get(key)();
      const hasExistingData = state.data !== undefined;
      return runFetch(args, hasExistingData);
    },
    cancel(): void {
      requestSeq++;
      if (activeSub && !activeSub.closed) {
        activeSub.unsubscribe();
      }
      activeSub = undefined;
      activeSubject?.complete();
      activeSubject = undefined;
      store.stopLoading(key);
    },
    invalidate(): void {
      lastFetchedAt = undefined;
      lastArgsKey = undefined;
      store.clear(key);
    },
  };
}

/**
 * Creates a type-safe, decorator-free functional loader for a keyed store slot,
 * with per-entity caching, SWR (`isRefreshing`), per-entity request cancellation,
 * and automatic cache invalidation via `store.invalidateCacheFor(key, id?)`.
 */
export function createKeyedLoader<
  TData extends StoreDataShape<TData>,
  K extends KeyedStoreKey<TData>,
  TRest extends readonly unknown[] = []
>(
  store: IStore<TData>,
  key: K,
  fetcher: (
    resourceKey: KeyedResourceEntryKey<TData, K>,
    ...rest: TRest
  ) =>
    | Observable<KeyedResourceEntryValue<TData, K>>
    | Promise<KeyedResourceEntryValue<TData, K>>,
  options: CreateLoaderOptions<
    readonly [KeyedResourceEntryKey<TData, K>, ...TRest]
  > = {}
): KeyedStoreLoader<
  KeyedResourceEntryKey<TData, K>,
  KeyedResourceEntryValue<TData, K>,
  TRest
> {
  type TKey = KeyedResourceEntryKey<TData, K>;
  type TValue = KeyedResourceEntryValue<TData, K>;
  type KeyedRecord = Partial<Record<TKey, ResourceState<TValue>>>;

  const strategy = options.strategy ?? "switch";
  const swallowError = options.catchError ?? true;
  const normalizeError = options.errorNormalizer ?? defaultErrorNormalizer;
  const cacheConfig = normalizeCacheOptions(options.cache);
  const clock = options.clock ?? Date.now;

  const cacheEntries = new Map<TKey, { timestamp: number; argsKey: string }>();
  const activeSubs = new Map<TKey, Subscription>();
  const activeSubjects = new Map<TKey, ReplaySubject<TValue>>();
  const seqByKey = new Map<TKey, number>();

  // Hook into store.invalidateCacheFor(key, resourceKey?) so cache entries are cleared without wiping store state.
  store.onCacheInvalidate?.(key, (event) => {
    if (event.resourceKey === undefined) {
      cacheEntries.clear();
      return;
    }
    cacheEntries.delete(event.resourceKey as TKey);
  });

  function resolveCommand(
    resourceKey: TKey,
    rest: TRest
  ): StoreDeadLetterCommand | undefined {
    const cmd = options.deadLetterCommand;
    if (!cmd) {
      return undefined;
    }
    return typeof cmd === "function" ? cmd(resourceKey, ...rest) : cmd;
  }

  function writeKeyedError(
    resourceKey: TKey,
    error: unknown,
    rest: TRest
  ): void {
    const state = store.get(key)();
    const data =
      (state.data as KeyedRecord | undefined) ??
      (createKeyedResourceData<TKey, TValue>() as KeyedRecord);

    const prevEntry = data[resourceKey];
    const nextEntry: ResourceState<TValue> = {
      ...prevEntry,
      isLoading: false,
      ...(prevEntry?.isRefreshing !== undefined ? { isRefreshing: false } : {}),
      status: "Error" as const,
      errors: normalizeError(error),
    };

    const nextData: KeyedRecord = {
      ...data,
      [resourceKey]: nextEntry,
    };

    const patch: Partial<ResourceState<unknown>> = {
      data: nextData as KeyedResourceData<TKey, TValue>,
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

    store.update(key, patch as Partial<TData[K]>, {
      deadLetter: createDeadLetterMeta(error, resolveCommand(resourceKey, rest)),
    });
  }

  function runKeyedFetch(
    resourceKey: TKey,
    rest: TRest,
    backgroundRefresh: boolean
  ): Observable<TValue> {
    const existingSub = activeSubs.get(resourceKey);
    const existingSubject = activeSubjects.get(resourceKey);

    if (
      strategy === "exhaust" &&
      existingSub &&
      !existingSub.closed &&
      existingSubject
    ) {
      return existingSubject.asObservable();
    }

    if (strategy === "switch" && existingSub && !existingSub.closed) {
      existingSub.unsubscribe();
      existingSubject?.complete();
    }

    const seq = (seqByKey.get(resourceKey) ?? 0) + 1;
    seqByKey.set(resourceKey, seq);

    const subject = new ReplaySubject<TValue>(1);
    activeSubjects.set(resourceKey, subject);

    if (backgroundRefresh) {
      store.startKeyedRefreshing(key, resourceKey);
    } else {
      store.startKeyedLoading(key, resourceKey);
    }

    const argsKey = serializeKey(rest);

    let sub: Subscription | undefined;
    let completed = false;
    sub = toObservable(fetcher(resourceKey, ...rest))
      .pipe(take(1))
      .subscribe({
        next: (entity) => {
          if (strategy === "switch" && seqByKey.get(resourceKey) !== seq) {
            return;
          }
          cacheEntries.set(resourceKey, { timestamp: clock(), argsKey });
          store.updateKeyedOne(key, resourceKey, entity);
          subject.next(entity);
        },
        error: (error: unknown) => {
          completed = true;
          if (strategy === "switch" && seqByKey.get(resourceKey) !== seq) {
            return;
          }
          cacheEntries.delete(resourceKey);
          writeKeyedError(resourceKey, error, rest);
          if (swallowError) {
            subject.complete();
          } else {
            subject.error(error);
          }
          options.callbackAfterComplete?.();
        },
        complete: () => {
          completed = true;
          if (sub && activeSubs.get(resourceKey) === sub) {
            activeSubs.delete(resourceKey);
          }
          subject.complete();
          options.callbackAfterComplete?.();
        },
      });

    if (!completed) {
      activeSubs.set(resourceKey, sub);
    }
    return subject.asObservable();
  }

  return {
    select(resourceKey) {
      return selectKeyed(store, key, resourceKey);
    },
    load(resourceKey: TKey, ...rest: TRest): Observable<TValue> {
      const state = store.get(key)();
      const keyed = state.data as KeyedRecord | undefined;
      const entry = cacheEntries.get(resourceKey);
      const argsKey = serializeKey(rest);

      if (cacheConfig && entry && entry.argsKey === argsKey && keyed) {
        const resourceState = keyed[resourceKey];
        const entity = resourceState?.data;
        const isSuccess = resourceState?.status === "Success";
        const age = clock() - entry.timestamp;
        const isExpired =
          cacheConfig.ttl !== CACHE_NO_TIMEOUT && age >= cacheConfig.ttl;

        if (isSuccess && entity !== undefined && !isExpired) {
          const isStale =
            cacheConfig.staleTime !== undefined && age >= cacheConfig.staleTime;

          if (!isStale) {
            return of(entity);
          }

          if (resourceState?.isRefreshing !== true) {
            runKeyedFetch(resourceKey, rest, true);
          }
          return of(entity);
        }
      }

      return runKeyedFetch(resourceKey, rest, false);
    },
    refresh(resourceKey: TKey, ...rest: TRest): Observable<TValue> {
      const keyed = store.get(key)().data as KeyedRecord | undefined;
      const hasEntity = keyed?.[resourceKey]?.data !== undefined;
      return runKeyedFetch(resourceKey, rest, hasEntity);
    },
    cancel(resourceKey?: TKey): void {
      if (resourceKey !== undefined) {
        seqByKey.set(resourceKey, (seqByKey.get(resourceKey) ?? 0) + 1);
        const sub = activeSubs.get(resourceKey);
        if (sub && !sub.closed) {
          sub.unsubscribe();
        }
        activeSubs.delete(resourceKey);
        activeSubjects.get(resourceKey)?.complete();
        activeSubjects.delete(resourceKey);
        return;
      }

      for (const [k, sub] of activeSubs.entries()) {
        seqByKey.set(k, (seqByKey.get(k) ?? 0) + 1);
        if (!sub.closed) {
          sub.unsubscribe();
        }
        activeSubjects.get(k)?.complete();
      }
      activeSubs.clear();
      activeSubjects.clear();
    },
    invalidate(resourceKey?: TKey): void {
      if (resourceKey !== undefined) {
        cacheEntries.delete(resourceKey);
        store.clearKeyedOne(key, resourceKey);
        return;
      }
      cacheEntries.clear();
      store.clear(key);
    },
  };
}
