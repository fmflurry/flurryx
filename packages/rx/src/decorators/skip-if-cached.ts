import type { Signal } from "@angular/core";
import { finalize, Observable, of, shareReplay, tap } from "rxjs";
import {
  isKeyedResourceData,
  CACHE_NO_TIMEOUT,
  DEFAULT_CACHE_TTL_MS,
} from "@flurryx/core";
import type { ResourceState, StoreEnum, KeyedResourceKey } from "@flurryx/core";

type StoreWithSignal<TKey extends StoreEnum> = {
  get: (key: TKey) => Signal<ResourceState<unknown>> | undefined;
};

interface CacheEntry {
  timestamp: number;
  args: string;
  inflight$?: Observable<unknown>;
}

const cacheState = new WeakMap<
  object,
  Map<StoreEnum, Map<string, CacheEntry>>
>();

function getStoreKeyMap(
  store: object,
  key: StoreEnum
): Map<string, CacheEntry> {
  let storeMap = cacheState.get(store);
  if (!storeMap) {
    storeMap = new Map();
    cacheState.set(store, storeMap);
  }

  let keyMap = storeMap.get(key);
  if (!keyMap) {
    keyMap = new Map();
    storeMap.set(key, keyMap);
  }

  return keyMap;
}

function getCacheEntry(
  store: object,
  key: StoreEnum,
  cacheKey: string
): CacheEntry | undefined {
  return getStoreKeyMap(store, key).get(cacheKey);
}

function setCacheEntry(
  store: object,
  key: StoreEnum,
  cacheKey: string,
  entry: CacheEntry
): void {
  getStoreKeyMap(store, key).set(cacheKey, entry);
}

function clearCacheEntry(
  store: object,
  key: StoreEnum,
  cacheKey: string
): void {
  getStoreKeyMap(store, key).delete(cacheKey);
}

function stableSerializeValue(
  value: unknown,
  seen: WeakSet<object>
): string {
  if (value === null) {
    return "null";
  }

  switch (typeof value) {
    case "undefined":
      return "undefined";
    case "boolean":
    case "number":
      return Object.is(value, -0) ? "-0" : String(value);
    case "bigint":
      return `${value.toString()}n`;
    case "string":
      return JSON.stringify(value);
    case "symbol":
      return `Symbol(${String(value.description ?? "")})`;
    case "function":
      return `Function(${value.name || "anonymous"})`;
    case "object":
      break;
  }

  const obj = value as object;
  if (seen.has(obj)) {
    return '"[Circular]"';
  }
  seen.add(obj);

  try {
    if (obj instanceof Date) {
      return `Date(${obj.getTime()})`;
    }

    if (obj instanceof RegExp) {
      return `RegExp(${obj.toString()})`;
    }

    if (obj instanceof Map) {
      const entries = Array.from(obj.entries()).map(
        ([k, v]) =>
          `${stableSerializeValue(k, seen)}=>${stableSerializeValue(v, seen)}`
      );
      return `Map{${entries.join(",")}}`;
    }

    if (obj instanceof Set) {
      const items = Array.from(obj.values()).map((v) =>
        stableSerializeValue(v, seen)
      );
      return `Set{${items.join(",")}}`;
    }

    if (Array.isArray(obj)) {
      return `[${obj.map((item) => stableSerializeValue(item, seen)).join(",")}]`;
    }

    const record = obj as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const pairs = keys.map(
      (key) => `${JSON.stringify(key)}:${stableSerializeValue(record[key], seen)}`
    );
    return `{${pairs.join(",")}}`;
  } finally {
    seen.delete(obj);
  }
}

function serializeArgs(args: unknown[]): string {
  if (args.length === 0) {
    return "[]";
  }
  return stableSerializeValue(args, new WeakSet<object>());
}

function deriveResourceKey(args: unknown[]): KeyedResourceKey | undefined {
  const key = args[0];
  if (typeof key === "string" || typeof key === "number") {
    return key;
  }
  return undefined;
}

function isExpired(
  timestamp: number | undefined,
  timeoutMs: number,
  now: number
): boolean {
  if (timeoutMs === CACHE_NO_TIMEOUT) {
    return false;
  }
  if (timestamp === undefined) {
    return false;
  }
  return now - timestamp >= timeoutMs;
}

interface StoreContext {
  store: object;
  storeSignal: Signal<ResourceState<unknown>>;
  currentState: ResourceState<unknown>;
}

function getStoreContext<TTarget, TKey extends StoreEnum>(
  instance: TTarget,
  storeKey: TKey,
  getStore: (i: TTarget) => StoreWithSignal<TKey> | undefined
): StoreContext | undefined {
  const store = getStore(instance);
  if (!store) {
    return undefined;
  }

  const storeSignal = store.get(storeKey);
  if (!storeSignal) {
    return undefined;
  }

  const currentState = storeSignal();
  if (currentState === null || currentState === undefined) {
    return undefined;
  }

  return { store, storeSignal, currentState };
}

interface CacheContext {
  isKeyedCall: boolean;
  resourceKey: KeyedResourceKey | undefined;
  keyedData: ReturnType<typeof isKeyedResourceData> extends true
    ? { entities: object; isLoading: object; status: object; errors: object }
    : undefined;
  runtimeCacheKey: string;
  keyedCacheEntry: CacheEntry | undefined;
  nonKeyedCacheEntry: CacheEntry | undefined;
}

function getCacheContext(
  store: object,
  storeKey: StoreEnum,
  args: unknown[],
  argsString: string,
  currentState: ResourceState<unknown>
): CacheContext {
  const keyedData = isKeyedResourceData(currentState.data)
    ? currentState.data
    : undefined;
  const resourceKey = keyedData ? deriveResourceKey(args) : undefined;
  const isKeyedCall = keyedData !== undefined && resourceKey !== undefined;

  const keyedCacheKey = argsString;
  const nonKeyedCacheKey = "__single__";
  const runtimeCacheKey = isKeyedCall ? keyedCacheKey : nonKeyedCacheKey;

  const keyedCacheEntry = getCacheEntry(store, storeKey, keyedCacheKey);
  const nonKeyedCacheEntry = getCacheEntry(store, storeKey, nonKeyedCacheKey);

  return {
    isKeyedCall,
    resourceKey,
    keyedData: keyedData as CacheContext["keyedData"],
    runtimeCacheKey,
    keyedCacheEntry,
    nonKeyedCacheEntry,
  };
}

function handleCacheErrors(
  store: object,
  storeKey: StoreEnum,
  context: CacheContext,
  currentState: ResourceState<unknown>
): void {
  if (!context.keyedData && currentState.status === "Error") {
    clearCacheEntry(store, storeKey, "__single__");
  }
  if (context.keyedData && context.resourceKey !== undefined) {
    const status = (
      context.keyedData as {
        status: Partial<Record<KeyedResourceKey, string>>;
      }
    ).status[context.resourceKey];
    if (status === "Error") {
      clearCacheEntry(store, storeKey, context.runtimeCacheKey);
    }
  }
}

interface CacheHitResult {
  hit: boolean;
  value?: Observable<unknown>;
}

function handleKeyedCache(
  store: object,
  storeKey: StoreEnum,
  context: CacheContext,
  timeoutMs: number,
  now: number,
  returnObservable: boolean,
  argsString: string
): CacheHitResult {
  const {
    keyedData,
    resourceKey,
    keyedCacheEntry,
    nonKeyedCacheEntry,
    runtimeCacheKey,
  } = context;

  if (!keyedData || resourceKey === undefined) {
    return { hit: false };
  }

  const typed = keyedData as {
    status: Partial<Record<KeyedResourceKey, string>>;
    entities: Partial<Record<KeyedResourceKey, unknown>>;
    isLoading: Partial<Record<KeyedResourceKey, boolean>>;
  };

  const status = typed.status[resourceKey];
  const entity = typed.entities[resourceKey];
  const loading = typed.isLoading[resourceKey] === true;

  // On the very first fetch for a keyed slot, state.data may still be undefined
  // when the cache entry is written, so it lands under "__single__". Match that
  // entry by argsString so the first keyed item still respects TTL expiration.
  const effectiveEntry =
    keyedCacheEntry ??
    (nonKeyedCacheEntry?.args === argsString ? nonKeyedCacheEntry : undefined);

  const expired = isExpired(effectiveEntry?.timestamp, timeoutMs, now);
  if (expired) {
    clearCacheEntry(store, storeKey, runtimeCacheKey);
    if (!keyedCacheEntry && nonKeyedCacheEntry?.args === argsString) {
      clearCacheEntry(store, storeKey, "__single__");
    }
  }

  if (!expired && status === "Success" && entity !== undefined) {
    if (returnObservable) {
      return { hit: true, value: of(entity) };
    }
    return { hit: true };
  }

  if (returnObservable) {
    if (effectiveEntry?.inflight$) {
      return { hit: true, value: effectiveEntry.inflight$ };
    }
  } else if (loading) {
    return { hit: true };
  }

  return { hit: false };
}

interface NonKeyedCacheExtra {
  readonly currentState: ResourceState<unknown>;
  readonly argsString: string;
  readonly storeSignal: Signal<ResourceState<unknown>>;
}

function handleNonKeyedCache(
  store: object,
  storeKey: StoreEnum,
  context: CacheContext,
  timeoutMs: number,
  now: number,
  returnObservable: boolean,
  extra: NonKeyedCacheExtra
): CacheHitResult {
  const { nonKeyedCacheEntry, runtimeCacheKey } = context;
  const { currentState, argsString, storeSignal } = extra;

  if (
    returnObservable &&
    nonKeyedCacheEntry?.args === argsString &&
    nonKeyedCacheEntry.inflight$
  ) {
    return { hit: true, value: nonKeyedCacheEntry.inflight$ };
  }

  const hasValidCacheState =
    currentState?.status === "Success" || currentState?.isLoading === true;

  if (
    nonKeyedCacheEntry &&
    isExpired(nonKeyedCacheEntry.timestamp, timeoutMs, now)
  ) {
    clearCacheEntry(store, storeKey, runtimeCacheKey);
  } else if (nonKeyedCacheEntry?.args === argsString && hasValidCacheState) {
    if (returnObservable) {
      if (nonKeyedCacheEntry.inflight$) {
        return { hit: true, value: nonKeyedCacheEntry.inflight$ };
      }
      return { hit: true, value: of(storeSignal().data) };
    }
    return { hit: true };
  }

  return { hit: false };
}

function createCachedObservable(
  result: Observable<unknown>,
  store: object,
  storeKey: StoreEnum,
  runtimeCacheKey: string,
  argsString: string
): Observable<unknown> {
  return result.pipe(
    tap({
      next: () => {
        setCacheEntry(store, storeKey, runtimeCacheKey, {
          timestamp: Date.now(),
          args: argsString,
        });
      },
      error: () => {
        clearCacheEntry(store, storeKey, runtimeCacheKey);
      },
    }),
    finalize(() => {
      const entry = getCacheEntry(store, storeKey, runtimeCacheKey);
      if (entry?.inflight$) {
        const { inflight$: _inflight$, ...rest } = entry;
        setCacheEntry(store, storeKey, runtimeCacheKey, rest);
      }
    }),
    shareReplay({ bufferSize: 1, refCount: true })
  );
}

/**
 * Method decorator that skips execution when the store already has valid cached data.
 *
 * **Cache hit** (method skipped) when:
 * - `status === 'Success'` or `isLoading === true`
 * - Timeout has not expired
 * - Method arguments match (compared via `JSON.stringify`)
 *
 * **Cache miss** (method executes) when:
 * - Initial state (no status, not loading)
 * - `status === 'Error'` (errors are never cached)
 * - Timeout expired
 * - Arguments changed
 *
 * **Keyed resources**: When the first argument is a `string | number` and the store
 * data is a `KeyedResourceData`, cache entries are tracked per resource key automatically.
 *
 * @param storeKey - The store slot to check for cached data.
 * @param storeGetter - Function to retrieve the store from the decorated class instance.
 * @param returnObservable - When `true`, returns `Observable` (with `shareReplay` for deduplication).
 *   When `false`, returns `void`.
 *   @default false
 * @param timeoutMs - Cache TTL in milliseconds. Use `CACHE_NO_TIMEOUT` for infinite.
 *   @default DEFAULT_CACHE_TTL_MS (300 000 ms / 5 minutes)
 *
 * @example
 * ```ts
 * @SkipIfCached('LIST', (i: ProductFacade) => i.store)
 * @Loading('LIST', (i: ProductFacade) => i.store)
 * loadProducts() {
 *   this.http.get('/api/products')
 *     .pipe(syncToStore(this.store, 'LIST'))
 *     .subscribe();
 * }
 * ```
 */
export function SkipIfCached<TKey extends StoreEnum>(
  storeKey: TKey,
  storeGetter: (instance: {
    store: StoreWithSignal<TKey>;
  }) => StoreWithSignal<TKey> | undefined,
  returnObservable?: boolean,
  timeoutMs?: number
): MethodDecorator;
/** @inheritDoc */
export function SkipIfCached<TTarget, TKey extends StoreEnum>(
  storeKey: TKey,
  storeGetter: (instance: TTarget) => StoreWithSignal<TKey> | undefined,
  returnObservable?: boolean,
  timeoutMs?: number
): MethodDecorator;
export function SkipIfCached<TTarget, TKey extends StoreEnum>(
  storeKey: TKey,
  storeGetter: (instance: TTarget) => StoreWithSignal<TKey> | undefined,
  returnObservable = false,
  timeoutMs = DEFAULT_CACHE_TTL_MS
): MethodDecorator {
  return function (
    _target: unknown,
    _propertyKey: string | symbol,
    descriptor: PropertyDescriptor
  ) {
    const originalMethod = descriptor.value as (
      this: TTarget,
      ...args: unknown[]
    ) => unknown;

    descriptor.value = function (this: TTarget, ...args: unknown[]) {
      const storeContext = getStoreContext(this, storeKey, storeGetter);
      if (!storeContext) {
        return originalMethod.apply(this, args);
      }
      const { store, storeSignal, currentState } = storeContext;

      const argsString = serializeArgs(args);
      const now = Date.now();
      const cacheContext = getCacheContext(
        store,
        storeKey,
        args,
        argsString,
        currentState
      );

      handleCacheErrors(store, storeKey, cacheContext, currentState);

      let cacheHit: CacheHitResult;

      if (cacheContext.isKeyedCall) {
        cacheHit = handleKeyedCache(
          store,
          storeKey,
          cacheContext,
          timeoutMs,
          now,
          returnObservable,
          argsString
        );
      } else {
        cacheHit = handleNonKeyedCache(
          store,
          storeKey,
          cacheContext,
          timeoutMs,
          now,
          returnObservable,
          { currentState, argsString, storeSignal }
        );
      }

      if (cacheHit.hit) {
        return cacheHit.value;
      }

      const result = originalMethod.apply(this, args);

      // Re-evaluate cache key in case originalMethod synchronously initialized keyed data
      const postState = storeSignal();
      const resolvedCacheKey =
        isKeyedResourceData(postState?.data) &&
        deriveResourceKey(args) !== undefined
          ? argsString
          : cacheContext.runtimeCacheKey;

      if (!returnObservable) {
        setCacheEntry(store, storeKey, resolvedCacheKey, {
          timestamp: now,
          args: argsString,
        });
        return result;
      }

      const inflight$ = createCachedObservable(
        result as Observable<unknown>,
        store,
        storeKey,
        resolvedCacheKey,
        argsString
      );

      setCacheEntry(store, storeKey, resolvedCacheKey, {
        timestamp: now,
        args: argsString,
        inflight$,
      });

      return inflight$;
    };

    return descriptor;
  };
}
