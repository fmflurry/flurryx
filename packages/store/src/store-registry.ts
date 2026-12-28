import { InjectionToken } from "@angular/core";

export interface ClearableStore {
  clearAll(): void;
}

/**
 * Injector-scoped registry of flurryx stores.
 *
 * Use `inject(STORE_REGISTRY).clearAll()` (or `provideStoreRegistry()` per
 * route/SSR request) to clear all stores belonging to a specific Angular
 * injector without affecting other concurrent requests on the server.
 */
export class StoreRegistry {
  private readonly storeRefs = new Set<WeakRef<ClearableStore>>();
  private readonly finalizer =
    typeof FinalizationRegistry === "function"
      ? new FinalizationRegistry<WeakRef<ClearableStore>>((ref) => {
          this.storeRefs.delete(ref);
        })
      : undefined;

  /** Registers a store with a weak reference so discarded stores can be garbage-collected. */
  track(store: ClearableStore): void {
    const ref = new WeakRef(store);
    this.storeRefs.add(ref);
    this.finalizer?.register(store, ref);
  }

  /** Calls `clearAll()` on every live store registered in this registry. */
  clearAll(): void {
    for (const ref of [...this.storeRefs]) {
      const store = ref.deref();
      if (!store) {
        this.storeRefs.delete(ref);
        continue;
      }
      store.clearAll();
    }
  }

  /** Returns the number of currently live stores tracked by this registry. */
  get size(): number {
    let count = 0;
    for (const ref of this.storeRefs) {
      if (ref.deref()) {
        count += 1;
      } else {
        this.storeRefs.delete(ref);
      }
    }
    return count;
  }

  /** Clears internal references (for testing). */
  reset(): void {
    this.storeRefs.clear();
  }
}

/**
 * Angular DI token for the injector-scoped {@link StoreRegistry}.
 *
 * Automatically isolated per `EnvironmentInjector` (including per SSR request
 * in `@angular/ssr`).
 */
export const STORE_REGISTRY = new InjectionToken<StoreRegistry>(
  "FlurryxStoreRegistry",
  {
    providedIn: "root",
    factory: () => new StoreRegistry(),
  }
);

/**
 * Provides a fresh, isolated {@link StoreRegistry} for a component, route,
 * or SSR application injector.
 */
export function provideStoreRegistry() {
  return {
    provide: STORE_REGISTRY,
    useFactory: () => new StoreRegistry(),
  };
}

const fallbackRegistry = new StoreRegistry();

export function trackStore(
  store: ClearableStore,
  options?: {
    readonly registry?: StoreRegistry;
    readonly isolateRegistry?: boolean;
  }
): void {
  if (options?.registry) {
    options.registry.track(store);
    if (options.isolateRegistry) {
      return;
    }
  }
  if (options?.isolateRegistry) {
    return;
  }
  fallbackRegistry.track(store);
}

/**
 * Clears every store instance tracked by the default flurryx registry.
 *
 * In SSR environments with concurrent requests, prefer injecting
 * `STORE_REGISTRY` (`inject(STORE_REGISTRY).clearAll()`) so each request clears
 * only its own injector's stores.
 */
export function clearAllStores(): void {
  fallbackRegistry.clearAll();
}

export function resetTrackedStoresForTests(): void {
  fallbackRegistry.reset();
}
