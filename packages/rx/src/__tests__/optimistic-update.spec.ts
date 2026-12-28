import { describe, it, expect, vi, beforeEach } from "vitest";
import { Subject, of, throwError } from "rxjs";

vi.mock("@angular/core", async () => {
  return import("../__mocks__/@angular/core");
});

import { LazyStore } from "@flurryx/store";
import type { KeyedResourceData, ResourceState } from "@flurryx/core";
import {
  optimisticKeyedUpdate,
  optimisticUpdate,
} from "../operators/optimistic-update";

interface Task {
  id: string;
  title: string;
  done: boolean;
}

type TestStoreData = {
  TASKS: ResourceState<Task[]>;
  TASK_DETAIL: ResourceState<KeyedResourceData<string, Task>>;
  OTHER: ResourceState<string>;
};

describe("optimisticUpdate", () => {
  let store: LazyStore<TestStoreData>;

  beforeEach(() => {
    store = new LazyStore<TestStoreData>();
    store.update("TASKS", {
      data: [{ id: "1", title: "Initial", done: false }],
      status: "Success",
      isLoading: false,
    });
  });

  it("applies optimistic data immediately and commits server response on success", async () => {
    const server$ = new Subject<Task>();

    const promise = optimisticUpdate(store, "TASKS", {
      optimistic: (list = []) => [
        ...list,
        { id: "temp-2", title: "Optimistic", done: false },
      ],
      request: () => server$,
      mapResponse: (created, optimisticList) =>
        optimisticList.map((t) => (t.id === "temp-2" ? created : t)),
    });

    // Immediately visible before server responds!
    expect(store.get("TASKS")().data).toHaveLength(2);
    expect(store.get("TASKS")().data?.[1]?.id).toBe("temp-2");

    server$.next({ id: "real-2", title: "Optimistic", done: false });
    server$.complete();

    const result = await promise;
    expect(result.committed).toBe(true);
    expect(result.rolledBack).toBe(false);
    expect(store.get("TASKS")().data?.[1]?.id).toBe("real-2");
    expect(store.get("TASKS")().status).toBe("Success");
  });

  it("rolls back only the target slot on failure while preserving other slots", async () => {
    const onRollback = vi.fn();
    const server$ = new Subject<Task[]>();

    const promise = optimisticUpdate(store, "TASKS", {
      optimistic: (list = []) => [
        ...list,
        { id: "temp", title: "Will fail", done: false },
      ],
      request: server$,
      deadLetterCommand: { type: "tasks.add" },
      onRollback,
    });

    // Concurrent mutation to ANOTHER slot while request is in flight
    store.update("OTHER", { data: "Keep me!", status: "Success" });
    expect(store.get("TASKS")().data).toHaveLength(2);

    server$.error({ status: 500, message: "Server crashed" });

    const result = await promise;
    expect(result.committed).toBe(false);
    expect(result.rolledBack).toBe(true);

    // Target slot rolled back to previous data + recorded error + DLQ
    expect(store.get("TASKS")().data).toEqual([
      { id: "1", title: "Initial", done: false },
    ]);
    expect(store.get("TASKS")().status).toBe("Error");
    expect(store.get("TASKS")().errors).toEqual([
      { code: "500", message: "Server crashed" },
    ]);
    expect(store.getDeadLetters()).toHaveLength(1);
    expect(onRollback).toHaveBeenCalledTimes(1);

    // Other slot was untouched!
    expect(store.get("OTHER")().data).toBe("Keep me!");
  });

  it("restores exact pre-optimistic ResourceState when recordErrorOnRollback is false", async () => {
    const result = await optimisticUpdate(store, "TASKS", {
      optimistic: () => [],
      request: Promise.reject(new Error("boom")),
      recordErrorOnRollback: false,
    });

    expect(result.rolledBack).toBe(true);
    expect(store.get("TASKS")().status).toBe("Success");
    expect(store.get("TASKS")().errors).toBeUndefined();
    expect(store.get("TASKS")().data).toEqual([
      { id: "1", title: "Initial", done: false },
    ]);
  });
});

describe("optimisticKeyedUpdate", () => {
  let store: LazyStore<TestStoreData>;

  beforeEach(() => {
    store = new LazyStore<TestStoreData>();
    store.updateKeyedOne("TASK_DETAIL", "1", {
      id: "1",
      title: "Original",
      done: false,
    });
  });

  it("applies optimistic entity immediately and commits on success", async () => {
    const result = await optimisticKeyedUpdate(store, "TASK_DETAIL", "1", {
      optimistic: (prev) => ({ ...prev!, done: true }),
      request: of({ id: "1", title: "Original", done: true }),
    });

    expect(result.committed).toBe(true);
    expect(store.selectKeyed("TASK_DETAIL", "1").entity()?.done).toBe(true);
  });

  it("rolls back only the failed keyed entity while keeping sibling updates intact", async () => {
    const server$ = new Subject<Task>();

    const promise = optimisticKeyedUpdate(store, "TASK_DETAIL", "1", {
      optimistic: (prev) => ({ ...prev!, title: "Edited optimistically" }),
      request: server$,
    });

    expect(store.selectKeyed("TASK_DETAIL", "1").entity()?.title).toBe(
      "Edited optimistically"
    );

    // Sibling entity updated concurrently
    store.updateKeyedOne("TASK_DETAIL", "2", {
      id: "2",
      title: "Sibling",
      done: false,
    });

    server$.error({ status: 409, message: "Conflict" });
    const result = await promise;

    expect(result.rolledBack).toBe(true);
    expect(store.selectKeyed("TASK_DETAIL", "1").entity()?.title).toBe(
      "Original"
    );
    expect(store.selectKeyed("TASK_DETAIL", "1").isError()).toBe(true);
    expect(store.selectKeyed("TASK_DETAIL", "2").entity()?.title).toBe(
      "Sibling"
    );
  });

  it("removes a newly added optimistic entity on rollback when it did not previously exist", async () => {
    const result = await optimisticKeyedUpdate(store, "TASK_DETAIL", "new-99", {
      optimistic: () => ({ id: "new-99", title: "Brand new", done: false }),
      request: throwError(() => new Error("rejected")),
      recordErrorOnRollback: false,
    });

    expect(result.rolledBack).toBe(true);
    expect(store.selectKeyed("TASK_DETAIL", "new-99").entity()).toBeUndefined();
    expect(store.selectKeyed("TASK_DETAIL", "new-99").status()).toBeUndefined();
  });

  it("keeps optimistic value when response is undefined and clears isRefreshing on rollback", async () => {
    const voidRes = await optimisticUpdate<TestStoreData, "TASKS", undefined>(
      store,
      "TASKS",
      {
        optimistic: () => [{ id: "v", title: "Kept", done: true }],
        request: Promise.resolve(undefined),
      }
    );
    expect(voidRes.committed).toBe(true);
    expect(store.get("TASKS")().data?.[0]?.id).toBe("v");

    store.startKeyedRefreshing("TASK_DETAIL", "1");
    const keyedVoid = await optimisticKeyedUpdate<
      TestStoreData,
      "TASK_DETAIL",
      undefined
    >(store, "TASK_DETAIL", "1", {
      optimistic: (prev) => ({ ...prev!, done: true }),
      request: Promise.resolve(undefined),
    });
    expect(keyedVoid.committed).toBe(true);

    store.startKeyedRefreshing("TASK_DETAIL", "1");
    const keyedRollback = await optimisticKeyedUpdate(store, "TASK_DETAIL", "1", {
      optimistic: (prev) => ({ ...prev!, title: "Temp" }),
      request: Promise.reject(new Error("fail")),
      recordErrorOnRollback: false,
    });
    expect(keyedRollback.rolledBack).toBe(true);
    expect(store.selectKeyed("TASK_DETAIL", "1").isRefreshing()).toBe(false);
    expect(store.selectKeyed("TASK_DETAIL", "1").status()).toBe("Success");
  });
});
