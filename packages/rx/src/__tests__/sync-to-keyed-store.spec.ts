import { describe, it, expect, vi, beforeEach } from "vitest";
import { of, throwError, Subject } from "rxjs";

vi.mock("@angular/core", async () => {
  return import("../__mocks__/@angular/core");
});

import { BaseStore } from "@flurryx/store";
import type { ResourceState, KeyedResourceData } from "@flurryx/core";
import { createKeyedResourceData } from "@flurryx/core";
import { syncToKeyedStore } from "../operators/sync-to-keyed-store";

enum TestEnum {
  ITEMS = "ITEMS",
}

interface TestData {
  [TestEnum.ITEMS]: ResourceState<
    KeyedResourceData<string, { id: string; name: string }>
  >;
}

class TestStore extends BaseStore<typeof TestEnum, TestData> {
  constructor() {
    super(TestEnum);
  }
}

describe("syncToKeyedStore", () => {
  let store: TestStore;

  beforeEach(() => {
    store = new TestStore();
    store.update(TestEnum.ITEMS, {
      data: createKeyedResourceData<string, { id: string; name: string }>(),
    });
  });

  it("should update keyed store on success", () => {
    const entity = { id: "1", name: "Item 1" };

    of(entity).pipe(syncToKeyedStore(store, TestEnum.ITEMS, "1")).subscribe();

    const state = store.get(TestEnum.ITEMS)();
    const item = store.get(TestEnum.ITEMS).for("1")();
    expect(item.data).toEqual(entity);
    expect(item.isLoading).toBe(false);
    expect(item.status).toBe("Success");
    expect(state.isLoading).toBe(false);
  });

  it("should mark keyed resource as loading on subscribe before emission", () => {
    const subject = new Subject<{ id: string; name: string }>();

    subject.pipe(syncToKeyedStore(store, TestEnum.ITEMS, "1")).subscribe();

    expect(store.get(TestEnum.ITEMS).for("1")().isLoading).toBe(true);
    expect(store.get(TestEnum.ITEMS)().isLoading).toBe(true);

    subject.next({ id: "1", name: "Loaded" });
    expect(store.get(TestEnum.ITEMS).for("1")().isLoading).toBe(false);
    expect(store.get(TestEnum.ITEMS).for("1")().data).toEqual({
      id: "1",
      name: "Loaded",
    });
  });

  it("should update keyed store on error", () => {
    const error = { status: 404, message: "Not found" };

    throwError(() => error)
      .pipe(syncToKeyedStore(store, TestEnum.ITEMS, "missing"))
      .subscribe({ error: () => {} });

    const item = store.get(TestEnum.ITEMS).for("missing")();
    expect(item.status).toBe("Error");
    expect(item.isLoading).toBe(false);
    expect(item.errors).toEqual([{ code: "404", message: "Not found" }]);
    expect(store.getDeadLetters()).toMatchObject([
      {
        error: "Not found",
        httpStatus: 404,
        httpMessage: "Not found",
      },
    ]);
  });

  it("should use mapResponse to transform data", () => {
    const response = { data: { id: "2", name: "Mapped" } };

    of(response)
      .pipe(
        syncToKeyedStore(store, TestEnum.ITEMS, "2", {
          mapResponse: (r: typeof response) => r.data,
        })
      )
      .subscribe();

    expect(store.get(TestEnum.ITEMS).for("2")().data).toEqual({
      id: "2",
      name: "Mapped",
    });
  });

  it("should initialize keyed data if store data is undefined", () => {
    store.clear(TestEnum.ITEMS);

    of({ id: "1", name: "First" })
      .pipe(syncToKeyedStore(store, TestEnum.ITEMS, "1"))
      .subscribe();

    expect(store.get(TestEnum.ITEMS).for("1")().data).toEqual({
      id: "1",
      name: "First",
    });
  });

  it("should call callbackAfterComplete on finalize", () => {
    const callback = vi.fn();

    of({ id: "1", name: "Test" })
      .pipe(
        syncToKeyedStore(store, TestEnum.ITEMS, "1", {
          completeOnFirstEmission: true,
          callbackAfterComplete: callback,
        })
      )
      .subscribe();

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("should use custom error normalizer", () => {
    const customNormalizer = vi
      .fn()
      .mockReturnValue([{ code: "KEYED_ERR", message: "keyed error" }]);

    throwError(() => new Error("fail"))
      .pipe(
        syncToKeyedStore(store, TestEnum.ITEMS, "k1", {
          errorNormalizer: customNormalizer,
        })
      )
      .subscribe({ error: () => {} });

    expect(customNormalizer).toHaveBeenCalled();
    expect(store.get(TestEnum.ITEMS).for("k1")().errors).toEqual([
      { code: "KEYED_ERR", message: "keyed error" },
    ]);
  });

  it("should still complete after first emission when other options are provided", () => {
    const subject = new Subject<{ id: string; name: string }>();
    const next = vi.fn();
    const complete = vi.fn();
    const callback = vi.fn();

    subject
      .pipe(
        syncToKeyedStore(store, TestEnum.ITEMS, "1", {
          callbackAfterComplete: callback,
        })
      )
      .subscribe({ next, complete });

    subject.next({ id: "1", name: "First" });
    subject.next({ id: "1", name: "Second" });

    expect(next).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("should enforce entity and key types at compile time", () => {
    if (false) {
      // @ts-expect-error wrong entity shape for keyed slot
      of({ wrong: true }).pipe(syncToKeyedStore(store, TestEnum.ITEMS, "1")).subscribe();
      // @ts-expect-error number key is not assignable to string key
      of({ id: "1", name: "ok" }).pipe(syncToKeyedStore(store, TestEnum.ITEMS, 123)).subscribe();
    }
    expect(true).toBe(true);
  });

  it("should clear isRefreshing on keyed success and error", () => {
    store.updateKeyedOne(TestEnum.ITEMS, "1", { id: "1", name: "Old" });
    store.startKeyedRefreshing(TestEnum.ITEMS, "1");
    expect(store.selectKeyed(TestEnum.ITEMS, "1").isRefreshing()).toBe(true);

    of({ id: "1", name: "Fresh" })
      .pipe(syncToKeyedStore(store, TestEnum.ITEMS, "1"))
      .subscribe();
    expect(store.selectKeyed(TestEnum.ITEMS, "1").isRefreshing()).toBe(false);

    store.startKeyedRefreshing(TestEnum.ITEMS, "1");
    throwError(() => new Error("err"))
      .pipe(syncToKeyedStore(store, TestEnum.ITEMS, "1"))
      .subscribe({ error: () => {} });
    expect(store.selectKeyed(TestEnum.ITEMS, "1").isRefreshing()).toBe(false);
  });
});
