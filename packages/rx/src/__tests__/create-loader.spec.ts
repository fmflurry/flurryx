import { describe, it, expect, vi, beforeEach } from "vitest";
import { of, Subject, throwError } from "rxjs";

vi.mock("@angular/core", async () => {
  return import("../__mocks__/@angular/core");
});

import { LazyStore } from "@flurryx/store";
import type { KeyedResourceData, ResourceState } from "@flurryx/core";
import { createKeyedLoader, createLoader } from "../loaders/create-loader";

interface Task {
  id: string;
  title: string;
}

type TestStoreData = {
  TASKS: ResourceState<Task[]>;
  TASK_DETAIL: ResourceState<KeyedResourceData<string, Task>>;
};

describe("createLoader", () => {
  let store: LazyStore<TestStoreData>;

  beforeEach(() => {
    store = new LazyStore<TestStoreData>();
  });

  it("loads data into the store and exposes a reactive ResourceView", () => {
    const fetcher = vi.fn(() => of([{ id: "1", title: "Ship it" }]));
    const loader = createLoader(store, "TASKS", fetcher);

    loader.load();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(loader.view.data()).toEqual([{ id: "1", title: "Ship it" }]);
    expect(loader.view.isLoading()).toBe(false);
    expect(loader.view.isRefreshing()).toBe(false);
    expect(loader.view.isSuccess()).toBe(true);
  });

  it("supports TTL caching and Stale-While-Revalidate (SWR) with isRefreshing", () => {
    let now = 1_000;
    const response1 = new Subject<Task[]>();
    const response2 = new Subject<Task[]>();
    let call = 0;

    const loader = createLoader(
      store,
      "TASKS",
      () => (++call === 1 ? response1 : response2),
      {
        cache: { staleTime: 5_000, ttl: 60_000 },
        clock: () => now,
      }
    );

    // 1. Initial load -> isLoading: true
    loader.load();
    expect(loader.view.isLoading()).toBe(true);
    expect(loader.view.isRefreshing()).toBe(false);

    response1.next([{ id: "1", title: "v1" }]);
    response1.complete();
    expect(loader.view.data()).toEqual([{ id: "1", title: "v1" }]);
    expect(loader.view.isLoading()).toBe(false);

    // 2. Within staleTime -> pure cache hit (no fetch)
    now += 2_000;
    loader.load();
    expect(call).toBe(1);
    expect(loader.view.isRefreshing()).toBe(false);

    // 3. Past staleTime, within ttl -> SWR background refresh (data stays visible, isRefreshing: true)
    now += 4_000;
    let swrEmitted: Task[] | undefined;
    loader.load().subscribe((v) => (swrEmitted = v));
    expect(swrEmitted).toEqual([{ id: "1", title: "v1" }]);
    expect(call).toBe(2);
    expect(loader.view.data()).toEqual([{ id: "1", title: "v1" }]);
    expect(loader.view.isLoading()).toBe(false);
    expect(loader.view.isRefreshing()).toBe(true);

    response2.next([{ id: "1", title: "v2" }]);
    response2.complete();
    expect(loader.view.data()).toEqual([{ id: "1", title: "v2" }]);
    expect(loader.view.isRefreshing()).toBe(false);

    // 4. Past ttl -> full cache miss (isLoading: true)
    now += 70_000;
    const response3 = new Subject<Task[]>();
    const loaderWithTtl = createLoader(store, "TASKS", () => response3, {
      cache: { staleTime: 5_000, ttl: 60_000 },
      clock: () => now,
    });
    loaderWithTtl.load();
    expect(loaderWithTtl.view.isLoading()).toBe(true);
  });

  it("cancels stale overlapping requests under strategy: 'switch' (eliminates race conditions)", () => {
    const req1 = new Subject<Task[]>();
    const req2 = new Subject<Task[]>();
    const fetcher = vi.fn((query: string) => (query === "q1" ? req1 : req2));

    const loader = createLoader(store, "TASKS", fetcher, {
      strategy: "switch",
    });

    loader.load("q1");
    loader.load("q2");

    // Stale req1 emits AFTER req2 started -> must be ignored!
    req1.next([{ id: "stale", title: "Old" }]);
    expect(loader.view.data()).toBeUndefined();

    // Fresh req2 emits -> applied!
    req2.next([{ id: "fresh", title: "New" }]);
    expect(loader.view.data()).toEqual([{ id: "fresh", title: "New" }]);
  });

  it("ignores concurrent calls under strategy: 'exhaust'", () => {
    const req1 = new Subject<Task[]>();
    const fetcher = vi.fn(() => req1);
    const loader = createLoader(store, "TASKS", fetcher, {
      strategy: "exhaust",
    });

    loader.load();
    loader.load();
    expect(fetcher).toHaveBeenCalledTimes(1);

    req1.next([{ id: "1", title: "Done" }]);
    req1.complete();
    expect(loader.view.data()).toEqual([{ id: "1", title: "Done" }]);
  });

  it("supports refresh(), cancel(), invalidate(), Promise fetchers, and error swallowing + deadLetterCommand", async () => {
    const onComplete = vi.fn();
    const loader = createLoader(
      store,
      "TASKS",
      () => Promise.resolve([{ id: "p1", title: "Promise" }]),
      { callbackAfterComplete: onComplete }
    );

    loader.load();
    await new Promise((r) => setTimeout(r, 0));
    expect(loader.view.data()).toEqual([{ id: "p1", title: "Promise" }]);
    expect(onComplete).toHaveBeenCalledTimes(1);

    // refresh() uses isRefreshing when data exists
    const pending = new Subject<Task[]>();
    const refreshLoader = createLoader(store, "TASKS", () => pending);
    refreshLoader.refresh();
    expect(refreshLoader.view.isRefreshing()).toBe(true);
    refreshLoader.cancel();
    expect(refreshLoader.view.isRefreshing()).toBe(false);

    // invalidate() clears slot
    refreshLoader.invalidate();
    expect(refreshLoader.view.data()).toBeUndefined();

    // Error is normalized, DLQ-recorded, and swallowed by default (no unhandled error)
    const errLoader = createLoader(
      store,
      "TASKS",
      () => throwError(() => ({ status: 503, message: "Down" })),
      {
        deadLetterCommand: () => ({ type: "tasks.reload" }),
      }
    );
    expect(() => errLoader.load()).not.toThrow();
    expect(errLoader.view.isError()).toBe(true);
    expect(errLoader.view.errors()).toEqual([{ code: "503", message: "Down" }]);
    expect(store.getDeadLetters()).toHaveLength(1);
    expect(store.getDeadLetters()[0]?.command).toEqual({ type: "tasks.reload" });

    // catchError: false propagates error to subscribers + cache: true works
    const throwingLoader = createLoader(
      store,
      "TASKS",
      () => throwError(() => new Error("raw-err")),
      { catchError: false, cache: true }
    );
    let caught: unknown;
    throwingLoader.load().subscribe({ error: (e) => (caught = e) });
    expect(caught).toBeInstanceOf(Error);

    // SWR refresh error retains previous data
    store.update("TASKS", { data: [{ id: "keep", title: "Keep" }], status: "Success" });
    const swrErrLoader = createLoader(
      store,
      "TASKS",
      () => throwError(() => new Error("refresh-fail")),
      { deadLetterCommand: { type: "static.cmd" } }
    );
    swrErrLoader.refresh();
    expect(swrErrLoader.view.data()).toEqual([{ id: "keep", title: "Keep" }]);
    expect(swrErrLoader.view.isError()).toBe(true);
  });
});

describe("createKeyedLoader", () => {
  let store: LazyStore<TestStoreData>;

  beforeEach(() => {
    store = new LazyStore<TestStoreData>();
  });

  it("manages per-entity caching, SWR isRefreshing, cancellation, and select()", () => {
    let now = 10_000;
    const req1 = new Subject<Task>();
    const req1Refresh = new Subject<Task>();
    const req2 = new Subject<Task>();
    let count1 = 0;

    const loader = createKeyedLoader(
      store,
      "TASK_DETAIL",
      (id: string) => {
        if (id === "1") {
          return ++count1 === 1 ? req1 : req1Refresh;
        }
        return req2;
      },
      {
        cache: { staleTime: 2_000, ttl: 30_000 },
        clock: () => now,
      }
    );

    const view1 = loader.select("1");
    const view2 = loader.select("2");

    loader.load("1");
    loader.load("2");
    req1.next({ id: "1", title: "Task 1" });
    req1.complete();
    req2.next({ id: "2", title: "Task 2" });
    req2.complete();

    expect(view1.entity()).toEqual({ id: "1", title: "Task 1" });
    expect(view2.entity()).toEqual({ id: "2", title: "Task 2" });

    // Within staleTime -> cache hit
    now += 1_000;
    loader.load("1");
    expect(count1).toBe(1);

    // Past staleTime -> SWR background refresh only for entity "1"
    now += 2_000;
    loader.load("1");
    expect(count1).toBe(2);
    expect(view1.isRefreshing()).toBe(true);
    expect(view2.isRefreshing()).toBe(false);

    req1Refresh.next({ id: "1", title: "Task 1 fresh" });
    req1Refresh.complete();
    expect(view1.entity()?.title).toBe("Task 1 fresh");
    expect(view1.isRefreshing()).toBe(false);

    // Keyed refresh() and switch/exhaust strategies
    const pendingKeyed = new Subject<Task>();
    const exhaustKeyed = createKeyedLoader(
      store,
      "TASK_DETAIL",
      (_id: string) => pendingKeyed,
      { strategy: "exhaust" }
    );
    exhaustKeyed.refresh("1");
    exhaustKeyed.load("1");
    expect(view1.isRefreshing()).toBe(true);
    exhaustKeyed.cancel("1");

    // Error on entity "3" with catchError: false and deadLetterCommand
    const errKeyed = createKeyedLoader(
      store,
      "TASK_DETAIL",
      (_id: string) => throwError(() => ({ status: 404, message: "Missing" })),
      {
        catchError: false,
        deadLetterCommand: (id) => ({ type: "task.load", payload: { id } }),
      }
    );
    let keyedErr: unknown;
    errKeyed.load("3").subscribe({ error: (e) => (keyedErr = e) });
    expect(keyedErr).toBeDefined();
    expect(errKeyed.select("3").isError()).toBe(true);
    expect(view1.entity()?.title).toBe("Task 1 fresh");

    // Invalidate one key vs all
    loader.invalidate("2");
    expect(view2.entity()).toBeUndefined();
    expect(view1.entity()).toBeDefined();

    loader.cancel("1");
    loader.cancel();
    loader.invalidate();
    expect(view1.entity()).toBeUndefined();
  });

  it("clears loader cache without wiping store state on store.invalidateCacheFor()", () => {
    let calls = 0;
    const tasksLoader = createLoader(
      store,
      "TASKS",
      () => {
        calls++;
        return of([{ id: String(calls), title: `Batch ${calls}` }]);
      },
      { cache: true }
    );

    tasksLoader.load();
    tasksLoader.load();
    expect(calls).toBe(1);

    // invalidateCacheFor clears cache without clearing current data
    store.invalidateCacheFor("TASKS");
    expect(store.get("TASKS")().data).toEqual([{ id: "1", title: "Batch 1" }]);

    tasksLoader.load();
    expect(calls).toBe(2);
    expect(store.get("TASKS")().data).toEqual([{ id: "2", title: "Batch 2" }]);

    // Keyed invalidateCacheFor(key, id) invalidates only that entity's cache
    let calls1 = 0;
    let calls2 = 0;
    const keyedLoader = createKeyedLoader(
      store,
      "TASK_DETAIL",
      (id: string) => {
        if (id === "1") {
          calls1++;
          return of({ id, title: `One v${calls1}` });
        }
        calls2++;
        return of({ id, title: `Two v${calls2}` });
      },
      { cache: true }
    );

    keyedLoader.load("1");
    keyedLoader.load("2");
    keyedLoader.load("1");
    keyedLoader.load("2");
    expect(calls1).toBe(1);
    expect(calls2).toBe(1);

    store.invalidateCacheFor("TASK_DETAIL", "1");
    expect(store.get("TASK_DETAIL").for("1")().data?.title).toBe("One v1");

    keyedLoader.load("1");
    keyedLoader.load("2");
    expect(calls1).toBe(2);
    expect(calls2).toBe(1);

    store.invalidateCacheFor("TASK_DETAIL");
    keyedLoader.load("2");
    expect(calls2).toBe(2);
  });
});
