import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@angular/core", async () => {
  return import("../__mocks__/@angular/core");
});

import { InjectionToken } from "@angular/core";
import {
  DestroyRef,
  signal,
  _resetProviders,
  _setProvider,
} from "../__mocks__/@angular/core";
import type { KeyedResourceData, ResourceState } from "@flurryx/core";
import {
  BaseStore,
  LazyStore,
  Store,
  StoreRegistry,
  STORE_REGISTRY,
  provideStore,
  provideStoreRegistry,
  clearAllStores,
  selectResource,
  selectKeyed,
  mirrorKey,
  deriveKey,
  deriveFrom,
  collectKeyed,
  createStorageStoreMessageChannel,
} from "../index";
import { resetTrackedStoresForTests } from "../store-registry";
import { createFromToken, injectFromMock } from "./test-helpers";

class MemoryStorage {
  private readonly entries = new Map<string, string>();
  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.entries.set(key, value);
  }
  removeItem(key: string): void {
    this.entries.delete(key);
  }
}

beforeEach(() => {
  _resetProviders();
  resetTrackedStoresForTests();
});

describe("SWR isRefreshing & fine-grained selectors", () => {
  interface ItemsConfig {
    LIST: string[];
    DETAILS: KeyedResourceData<string, { id: string; title: string }>;
  }

  it("supports startRefreshing without clearing existing data and exposes ResourceView signals", () => {
    const token = Store.for<ItemsConfig>().build();
    const store = createFromToken(token);
    const view = store.select("LIST");

    expect(view.data()).toBeUndefined();
    expect(view.isLoading()).toBe(false);
    expect(view.isRefreshing()).toBe(false);
    expect(view.isSuccess()).toBe(false);
    expect(view.isError()).toBe(false);

    store.update("LIST", { data: ["a", "b"], status: "Success", isLoading: false });
    expect(view.data()).toEqual(["a", "b"]);
    expect(view.isSuccess()).toBe(true);

    store.startRefreshing("LIST");
    expect(view.data()).toEqual(["a", "b"]);
    expect(view.isLoading()).toBe(false);
    expect(view.isRefreshing()).toBe(true);

    store.stopLoading("LIST");
    expect(view.isRefreshing()).toBe(false);
  });

  it("supports startKeyedRefreshing and reactive selectKeyed views", () => {
    const token = Store.for<ItemsConfig>().build();
    const store = createFromToken(token);
    const selectedId = signal<string | undefined>("1");

    const reactiveView = store.selectKeyed("DETAILS", selectedId);
    const staticView = selectKeyed(store, "DETAILS", "2");
    const resourceView = selectResource(store, "DETAILS");

    store.updateKeyedOne("DETAILS", "1", { id: "1", title: "One" });
    store.updateKeyedOne("DETAILS", "2", { id: "2", title: "Two" });

    expect(reactiveView.entity()).toEqual({ id: "1", title: "One" });
    expect(reactiveView.isSuccess()).toBe(true);
    expect(reactiveView.isRefreshing()).toBe(false);

    store.startKeyedRefreshing("DETAILS", "1");
    expect(reactiveView.isRefreshing()).toBe(true);
    expect(staticView.isRefreshing()).toBe(false);
    expect(resourceView.isRefreshing()).toBe(true);

    // Updating entity 1 clears refreshing
    store.updateKeyedOne("DETAILS", "1", { id: "1", title: "One updated" });
    expect(reactiveView.isRefreshing()).toBe(false);
    expect(reactiveView.entity()?.title).toBe("One updated");
    expect(resourceView.isRefreshing()).toBe(false);

    // Switching reactive signal key switches entity seamlessly
    selectedId.set("2");
    expect(reactiveView.entity()).toEqual({ id: "2", title: "Two" });

    // Undefined key returns safe defaults
    selectedId.set(undefined);
    expect(reactiveView.entity()).toBeUndefined();
    expect(reactiveView.isLoading()).toBe(false);
    expect(reactiveView.isRefreshing()).toBe(false);
    expect(reactiveView.isSuccess()).toBe(false);
    expect(reactiveView.isError()).toBe(false);
    expect(reactiveView.status()).toBeUndefined();
    expect(reactiveView.errors()).toBeUndefined();
  });

  it("falls back to startRefreshing when startKeyedRefreshing is called before keyed data exists", () => {
    enum E {
      DETAILS = "DETAILS",
    }
    interface D {
      [E.DETAILS]: ResourceState<KeyedResourceData<string, { id: string }>>;
    }
    class S extends BaseStore<typeof E, D> {
      constructor() {
        super(E);
      }
    }
    const store = new S();
    store.startKeyedRefreshing(E.DETAILS, "1");
    expect(store.select(E.DETAILS).isRefreshing()).toBe(true);
    store.updateKeyedOne(E.DETAILS, "1", { id: "1" });
    expect(store.select(E.DETAILS).isRefreshing()).toBe(false);

    store.startKeyedRefreshing(E.DETAILS, "1");
    store.clearKeyedOne(E.DETAILS, "1");
    expect(store.select(E.DETAILS).isRefreshing()).toBe(false);
  });
});

describe("SSR-safe StoreRegistry & DI scoping", () => {
  interface UserConfig {
    USER: string;
  }

  it("isolates stores per StoreRegistry when isolateRegistry is true", () => {
    const req1Registry = new StoreRegistry();
    const req2Registry = new StoreRegistry();

    const store1 = new LazyStore<{ USER: ResourceState<string> }>({
      registry: req1Registry,
      isolateRegistry: true,
    });
    const store2 = new LazyStore<{ USER: ResourceState<string> }>({
      registry: req2Registry,
      isolateRegistry: true,
    });

    store1.update("USER", { data: "Alice", status: "Success" });
    store2.update("USER", { data: "Bob", status: "Success" });

    expect(req1Registry.size).toBe(1);
    expect(req2Registry.size).toBe(1);

    // Clearing global fallback registry does NOT affect isolated SSR stores
    clearAllStores();
    expect(store1.get("USER")().data).toBe("Alice");
    expect(store2.get("USER")().data).toBe("Bob");

    // Clearing request 1's registry clears ONLY request 1
    req1Registry.clearAll();
    expect(store1.get("USER")().data).toBeUndefined();
    expect(store2.get("USER")().data).toBe("Bob");
  });

  it("supports provideStoreRegistry and provideStore with providedIn: null", () => {
    const regProvider = provideStoreRegistry();
    expect(regProvider.provide).toBe(STORE_REGISTRY);
    const customRegistry = regProvider.useFactory();
    _setProvider(STORE_REGISTRY, customRegistry);

    const ScopedStore = Store.for<UserConfig>().build({ providedIn: null });
    expect(
      (ScopedStore as unknown as { options?: { providedIn?: string | null } })
        .options?.providedIn
    ).toBeNull();

    const provider = provideStore(ScopedStore);
    expect(provider.provide).toBe(ScopedStore);
    const store = provider.useFactory();

    store.update("USER", { data: "Scoped", status: "Success" });
    expect(customRegistry.size).toBe(1);
    customRegistry.clearAll();
    expect(store.get("USER")().data).toBeUndefined();

    const foreignToken = new InjectionToken<string>("Foreign");
    expect(() => provideStore(foreignToken)).toThrow("provideStore");
  });

  it("auto-cleans mirrors when DestroyRef destroys a scoped store", () => {
    const SourceStore = Store.for<UserConfig>().build();
    const TargetStore = Store.for<UserConfig>()
      .mirror(SourceStore, "USER")
      .build({ providedIn: null });

    const destroyRef = new DestroyRef();
    _setProvider(DestroyRef, destroyRef);

    const source = injectFromMock(SourceStore);
    const target = provideStore(TargetStore).useFactory();

    source.update("USER", { data: "First", status: "Success" });
    expect(target.get("USER")().data).toBe("First");

    destroyRef.destroy();

    source.update("USER", { data: "AfterDestroy", status: "Success" });
    expect(target.get("USER")().data).toBe("First");
  });
});

describe("Automatic hydration from persistent channels", () => {
  it("hydrates state and undo/redo history from storage without duplicating channel messages", () => {
    const storage = new MemoryStorage();

    const channel1 = createStorageStoreMessageChannel<{
      THEME: ResourceState<string>;
      COUNT: ResourceState<number>;
    }>({ storage, storageKey: "settings" });

    const store1 = new LazyStore({ channel: channel1 });
    store1.update("THEME", { data: "dark", status: "Success" });
    store1.update("COUNT", { data: 42, status: "Success" });
    expect(store1.getMessages()).toHaveLength(2);

    // Reload: new store instance with hydrate: true
    const channel2 = createStorageStoreMessageChannel<{
      THEME: ResourceState<string>;
      COUNT: ResourceState<number>;
    }>({ storage, storageKey: "settings" });

    const store2 = new LazyStore({ channel: channel2, hydrate: true });
    expect(store2.get("THEME")().data).toBe("dark");
    expect(store2.get("COUNT")().data).toBe(42);
    // No duplicate messages persisted!
    expect(store2.getMessages()).toHaveLength(2);
    // Full undo/redo timeline restored!
    expect(store2.history()).toHaveLength(3);
    expect(store2.undo()).toBe(true);
    expect(store2.get("COUNT")().data).toBeUndefined();
    expect(store2.get("THEME")().data).toBe("dark");
  });

  it("supports schema migration during hydration", () => {
    const storage = new MemoryStorage();
    const channel1 = createStorageStoreMessageChannel<{
      THEME: ResourceState<string>;
      COUNT: ResourceState<number>;
    }>({ storage, storageKey: "migrated-settings" });

    const store1 = new LazyStore({ channel: channel1 });
    store1.update("THEME", { data: "old-dark", status: "Success" });

    const channel2 = createStorageStoreMessageChannel<{
      THEME: ResourceState<string>;
      COUNT: ResourceState<number>;
    }>({ storage, storageKey: "migrated-settings" });

    const store2 = new LazyStore({
      channel: channel2,
      hydrate: {
        version: 2,
        migrate: (snapshot, version) => {
          expect(version).toBe(2);
          return {
            ...snapshot,
            THEME: {
              ...snapshot.THEME,
              data: snapshot.THEME?.data === "old-dark" ? "midnight" : "light",
            },
          };
        },
      },
    });

    expect(store2.get("THEME")().data).toBe("midnight");
  });
});

describe("syncInitial & multi-source deriveFrom", () => {
  interface ProjectsConfig {
    SELECTED_ID: string;
  }
  interface TasksConfig {
    TASKS: Array<{ id: string; projectId: string; title: string }>;
  }
  interface DashboardConfig {
    FILTERED_TASKS: Array<{ id: string; projectId: string; title: string }>;
  }

  it("syncs initial state when syncInitial is enabled on mirrorKey, deriveKey, and collectKeyed", () => {
    const src = new LazyStore<{
      ITEM: ResourceState<{ id: string; name: string }>;
    }>();
    src.update("ITEM", {
      data: { id: "a", name: "Alpha" },
      status: "Success",
    });

    const mirrored = new LazyStore<{
      ITEM: ResourceState<{ id: string; name: string }>;
    }>();
    mirrorKey(src, "ITEM", mirrored, { syncInitial: true });
    expect(mirrored.get("ITEM")().data).toEqual({ id: "a", name: "Alpha" });

    const derived = new LazyStore<{ TITLE: ResourceState<string> }>();
    deriveKey(src, "ITEM", derived, "TITLE", {
      mapData: (item) => item?.name ?? "",
      syncInitial: true,
    });
    expect(derived.get("TITLE")().data).toBe("Alpha");

    const collected = new LazyStore<{
      CACHE: ResourceState<KeyedResourceData<string, { id: string; name: string }>>;
    }>();
    collectKeyed(src, "ITEM", collected, "CACHE", {
      extractId: (item: { id: string; name: string } | undefined) => item?.id,
      syncInitial: true,
    });
    expect(collected.get("CACHE")().data?.entities["a"]).toEqual({
      id: "a",
      name: "Alpha",
    });
  });

  it("derives reactively from multiple stores using deriveFrom and builder .deriveFrom()", () => {
    const ProjectsStore = Store.for<ProjectsConfig>().build();
    const TasksStore = Store.for<TasksConfig>().build();
    const DashboardStore = Store.for<DashboardConfig>()
      .deriveFrom(
        [
          [ProjectsStore, "SELECTED_ID"],
          [TasksStore, "TASKS"],
        ] as const,
        "FILTERED_TASKS",
        {
          mapData: ([selectedId, tasks]) =>
            (tasks ?? []).filter((t) => !selectedId || t.projectId === selectedId),
        }
      )
      .build();

    const projects = injectFromMock(ProjectsStore);
    const tasks = injectFromMock(TasksStore);
    const dashboard = createFromToken(DashboardStore);

    tasks.update("TASKS", {
      data: [
        { id: "1", projectId: "p1", title: "A" },
        { id: "2", projectId: "p2", title: "B" },
      ],
      status: "Success",
    });
    expect(dashboard.get("FILTERED_TASKS")().data).toHaveLength(2);

    projects.update("SELECTED_ID", { data: "p1", status: "Success" });
    expect(dashboard.get("FILTERED_TASKS")().data).toEqual([
      { id: "1", projectId: "p1", title: "A" },
    ]);
    expect(dashboard.get("FILTERED_TASKS")().status).toBe("Success");

    // Aggregates loading & refreshing & error across sources
    tasks.startRefreshing("TASKS");
    expect(dashboard.get("FILTERED_TASKS")().isRefreshing).toBe(true);

    tasks.startLoading("TASKS");
    expect(dashboard.get("FILTERED_TASKS")().isLoading).toBe(true);

    projects.update("SELECTED_ID", {
      status: "Error",
      errors: [{ code: "500", message: "boom" }],
    });
    expect(dashboard.get("FILTERED_TASKS")().status).toBe("Error");
    expect(dashboard.get("FILTERED_TASKS")().errors).toEqual([
      { code: "500", message: "boom" },
    ]);
  });

  it("supports imperative deriveFrom cleanup and destroyRef", () => {
    const s1 = new LazyStore<{ A: ResourceState<number> }>();
    const s2 = new LazyStore<{ B: ResourceState<number> }>();
    const target = new LazyStore<{ SUM: ResourceState<number> }>();
    const destroyRef = new DestroyRef();

    s1.update("A", { data: 2, status: "Success" });
    s2.update("B", { data: 3, status: "Success" });

    deriveFrom([[s1, "A"], [s2, "B"]] as const, target, "SUM", {
      mapData: ([a, b]) => (a ?? 0) + (b ?? 0),
      destroyRef,
    });

    expect(target.get("SUM")().data).toBe(5);
    s1.update("A", { data: 10, status: "Success" });
    expect(target.get("SUM")().data).toBe(13);

    destroyRef.destroy();
    s2.update("B", { data: 99, status: "Success" });
    expect(target.get("SUM")().data).toBe(13);
  });
});
