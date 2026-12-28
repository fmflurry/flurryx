import { describe, it, expect, vi } from "vitest";

vi.mock("@angular/core", async () => {
  return import("../__mocks__/@angular/core");
});

import { LazyStore } from "@flurryx/store";
import type { ResourceState } from "@flurryx/core";
import {
  connectReduxDevTools,
  createStoreDevtools,
  diffSnapshots,
  formatActionName,
  formatDeadLetterDisplay,
  formatMessageTarget,
  formatMessageTypeLabel,
  parseDevtoolsSession,
  type InspectableStore,
  type ReduxDevToolsIncomingMessage,
} from "../index";

type CounterStoreData = {
  COUNT: ResourceState<number>;
  LABEL: ResourceState<string>;
};

describe("@flurryx/devtools formatters", () => {
  it("formats message labels, targets, action names, and dead-letter displays", () => {
    expect(formatMessageTypeLabel("update")).toBe("Updated");
    expect(formatMessageTypeLabel("startRefreshing")).toBe("Refreshing");
    expect(formatMessageTypeLabel("custom")).toBe("custom");

    expect(formatMessageTarget(null)).toBe("Initial snapshot");
    expect(formatMessageTarget({ type: "clearAll" })).toBe("All slots");
    expect(formatMessageTarget({ type: "update", key: "TASKS" })).toBe("TASKS");
    expect(
      formatMessageTarget({
        type: "updateKeyedOne",
        key: "TASKS",
        resourceKey: "42",
      })
    ).toBe("TASKS[42]");

    expect(formatActionName("TasksStore", null)).toBe("[TasksStore] @@INIT");
    expect(
      formatActionName("TasksStore", { type: "update", key: "TASKS" })
    ).toBe("[TasksStore] update: TASKS");

    expect(
      formatDeadLetterDisplay({
        error: "Server err",
        httpStatus: 503,
        httpMessage: "Service Unavailable",
      })
    ).toEqual({
      label: "HTTP 503",
      summary: "HTTP 503: Service Unavailable",
      isHttpError: true,
    });

    expect(
      formatDeadLetterDisplay({
        status: "dead-letter",
        error: "Failed",
      })
    ).toEqual({
      label: "Dead letter",
      summary: "Failed",
      isHttpError: false,
    });

    expect(
      formatDeadLetterDisplay({
        error: null,
        httpStatus: 502,
      })
    ).toEqual({
      label: "HTTP 502",
      summary: "HTTP 502: Request failed",
      isHttpError: true,
    });

    expect(
      formatDeadLetterDisplay({
        error: null,
      })
    ).toEqual({
      label: "Error",
      summary: "Operation failed",
      isHttpError: false,
    });
  });
});

describe("createStoreDevtools & diffSnapshots", () => {
  it("throws when initialized with no stores", () => {
    expect(() => createStoreDevtools([])).toThrow("at least one store");
  });

  it("inspects timeline, diffs snapshots, time-travels, handles dead letters, and exports sessions", () => {
    const store1 = new LazyStore<CounterStoreData>();
    const store2 = new LazyStore<{ TITLE: ResourceState<string> }>();

    const devtools = createStoreDevtools([
      { name: "CounterStore", store: store1 as unknown as InspectableStore },
      { name: "TitleStore", store: store2 as unknown as InspectableStore },
    ]);

    expect(devtools.activeSource().name).toBe("CounterStore");
    expect(devtools.canUndo()).toBe(false);
    expect(devtools.operationCount()).toBe(0);

    store1.update("COUNT", { data: 1, status: "Success" });
    store1.update("LABEL", { data: "hello", status: "Success" });
    store1.update(
      "COUNT",
      { status: "Error", errors: [{ code: "500", message: "boom" }] },
      {
        deadLetter: {
          error: "boom",
          httpStatus: 500,
          httpMessage: "Server Error",
          command: { type: "count.sync" },
        },
      }
    );

    expect(devtools.operationCount()).toBe(3);
    expect(devtools.canUndo()).toBe(true);
    expect(devtools.timeline()).toHaveLength(4);
    expect(devtools.timeline()[1]?.label).toBe("Updated");
    expect(devtools.timeline()[1]?.target).toBe("COUNT");
    expect(devtools.deadLetters()).toHaveLength(1);
    expect(devtools.deadLetters()[0]?.display.label).toBe("HTTP 500");

    // Diff at index 2 (LABEL added, COUNT unchanged)
    const diffs = devtools.diffAt(2);
    expect(diffs.find((d) => d.key === "COUNT")?.kind).toBe("unchanged");
    expect(diffs.find((d) => d.key === "LABEL")?.kind).toBe("added");

    // Time travel via devtools
    expect(devtools.undo()).toBe(true);
    expect(devtools.canRedo()).toBe(true);
    expect(devtools.redo()).toBe(true);
    devtools.restoreAt(1);
    expect(store1.get("COUNT")().data).toBe(1);
    devtools.restoreResource("COUNT", 0);
    expect(store1.get("COUNT")().data).toBeUndefined();

    // Replay & export session
    const firstMsgId = store1.messages()[0]!.id;
    expect(devtools.replay(firstMsgId)).toBe(1);
    expect(devtools.replayDeadLetter(999)).toBe(false);
    expect(devtools.replayAllDeadLetters()).toBeGreaterThanOrEqual(0);
    expect(devtools.diffAt(999)).toEqual([]);
    expect(devtools.diffAt()).toBeDefined();

    const exported = devtools.exportSession();
    const parsed = parseDevtoolsSession(exported);
    expect(parsed.version).toBe(1);
    expect(parsed.storeName).toBe("CounterStore");
    expect(parsed.messages.length).toBeGreaterThan(0);

    expect(() => parseDevtoolsSession('{"bad":true}')).toThrow(
      "Invalid flurryx devtools session"
    );

    // Switch active store
    devtools.selectStore(1);
    expect(devtools.activeSource().name).toBe("TitleStore");
  });

  it("detects removed and changed slots in diffSnapshots", () => {
    const diffs = diffSnapshots(
      {
        A: { data: 1, isLoading: false, status: "Success" },
        B: { data: "gone", isLoading: false, status: "Success" },
      },
      {
        A: { data: 2, isLoading: false, status: "Success" },
      }
    );

    expect(diffs.find((d) => d.key === "A")?.kind).toBe("changed");
    expect(diffs.find((d) => d.key === "B")?.kind).toBe("removed");
  });
});

describe("connectReduxDevTools", () => {
  it("is a safe no-op when Redux DevTools Extension is not present", () => {
    const store = new LazyStore<CounterStoreData>();
    const handle = connectReduxDevTools(store);
    expect(() => handle.sync()).not.toThrow();
    expect(() => handle.disconnect()).not.toThrow();
  });

  it("streams LazyStore mutations and handles JUMP_TO_ACTION and RESET from Redux DevTools", () => {
    const store = new LazyStore<CounterStoreData>();
    const init = vi.fn();
    const send = vi.fn();
    const unsubscribe = vi.fn();
    let listener: ((msg: ReduxDevToolsIncomingMessage) => void) | undefined;

    const mockExtension = {
      connect: vi.fn(() => ({
        init,
        send,
        subscribe: (fn: (msg: ReduxDevToolsIncomingMessage) => void) => {
          listener = fn;
          return unsubscribe;
        },
        unsubscribe,
      })),
    };

    const destroyCallbacks: Array<() => void> = [];
    const handle = connectReduxDevTools(store, {
      name: "DemoStore",
      extension: mockExtension,
      destroyRef: { onDestroy: (fn) => destroyCallbacks.push(fn) },
    });

    expect(init).toHaveBeenCalledTimes(1);

    // LazyStore mutations created AFTER connect still stream immediately!
    store.update("COUNT", { data: 10, status: "Success" });
    store.update("COUNT", { data: 20, status: "Success" });

    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]![0]).toMatchObject({
      type: "[DemoStore] update: COUNT",
    });

    // Non-DISPATCH messages are ignored safely
    listener?.({ type: "START" });
    // Time-travel via Redux DevTools JUMP_TO_ACTION
    listener?.({
      type: "DISPATCH",
      payload: { type: "JUMP_TO_ACTION", actionId: 1 },
    });
    expect(store.get("COUNT")().data).toBe(10);

    // sync() when no new history entries exist is a no-op
    handle.sync();

    // RESET jumps back to initial state
    listener?.({
      type: "DISPATCH",
      payload: { type: "RESET" },
    });
    expect(store.get("COUNT")().data).toBeUndefined();
    expect(init).toHaveBeenCalledTimes(2);

    // Disconnect via DestroyRef restores methods and stops sending
    destroyCallbacks.forEach((cb) => cb());
    send.mockClear();
    store.update("COUNT", { data: 99, status: "Success" });
    expect(send).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalled();
    handle.disconnect();
  });

  it("auto-detects globalThis.__REDUX_DEVTOOLS_EXTENSION__ when extension option is omitted", () => {
    const store = new LazyStore<CounterStoreData>();
    const connect = vi.fn(() => ({
      init: vi.fn(),
      send: vi.fn(),
      subscribe: () => () => {},
    }));
    const g = globalThis as Record<string, unknown>;
    g["__REDUX_DEVTOOLS_EXTENSION__"] = { connect };
    try {
      const handle = connectReduxDevTools(store);
      expect(connect).toHaveBeenCalledWith({ name: "FlurryxStore" });
      handle.disconnect();
    } finally {
      delete g["__REDUX_DEVTOOLS_EXTENSION__"];
    }
  });
});
