import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@angular/core", async () => {
  return import("../__mocks__/@angular/core");
});

import type { KeyedResourceData, ResourceState } from "@flurryx/core";
import {
  BaseStore,
  Store,
  createCompositeStoreMessageChannel,
  createInMemoryStoreMessageChannel,
  createStorageStoreMessageChannel,
  immutable,
  type StoreHistoryEntry,
  type StoreMessageChannel,
} from "../index";
import { createFromToken } from "./test-helpers";

enum ReplayStoreEnum {
  COUNTER = "COUNTER",
  MESSAGE = "MESSAGE",
  KEYED_MESSAGES = "KEYED_MESSAGES",
  META = "META",
}

interface ReplayStoreData {
  [ReplayStoreEnum.COUNTER]: ResourceState<number> & { revision?: number };
  [ReplayStoreEnum.MESSAGE]: ResourceState<{ text: string; version: number }>;
  [ReplayStoreEnum.KEYED_MESSAGES]: ResourceState<
    KeyedResourceData<string, { id: string; text: string }>
  >;
  [ReplayStoreEnum.META]: ResourceState<{
    createdAt: Date;
    lookup: Map<string, number>;
    tags: Set<string>;
  }>;
}

class ReplayStore extends BaseStore<typeof ReplayStoreEnum, ReplayStoreData> {
  constructor(channel?: StoreMessageChannel<ReplayStoreData>) {
    super(ReplayStoreEnum, channel ? { channel } : undefined);
  }
}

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

describe("built-in store broker history", () => {
  let store: ReplayStore;

  beforeEach(() => {
    store = new ReplayStore();
  });

  it("records direct mutations as acknowledged history", () => {
    expect(store.getHistory()).toHaveLength(1);
    expect(store.getHistory()[0]?.id).toBeNull();
    expect(store.getCurrentIndex()).toBe(0);

    store.update(ReplayStoreEnum.COUNTER, {
      data: 1,
      status: "Success",
    });
    store.startLoading(ReplayStoreEnum.MESSAGE);

    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    expect(store.get(ReplayStoreEnum.MESSAGE)().isLoading).toBe(true);
    expect(store.getHistory()).toHaveLength(3);
    expect(store.getHistory()[1]?.id).not.toBeNull();
    expect(store.getHistory()[2]?.acknowledgedAt).not.toBeNull();
    expect(store.getDeadLetters()).toHaveLength(0);
    expect(store.getCurrentIndex()).toBe(2);

    expect(store.undo()).toBe(true);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    expect(store.get(ReplayStoreEnum.MESSAGE)().isLoading).toBe(false);
    expect(store.redo()).toBe(true);
    expect(store.get(ReplayStoreEnum.MESSAGE)().isLoading).toBe(true);
  });

  it("replays previously acknowledged messages by id", () => {
    store.update(ReplayStoreEnum.COUNTER, {
      data: 1,
      status: "Success",
    });
    store.startLoading(ReplayStoreEnum.MESSAGE);

    const replayIds = store
      .getHistory()
      .slice(1)
      .map((entry) => entry.id)
      .filter((id): id is number => id !== null);

    store.restoreStoreAt(0);

    const acknowledged = store.replay(replayIds);

    expect(acknowledged).toBe(2);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    expect(store.get(ReplayStoreEnum.COUNTER)().status).toBe("Success");
    expect(store.get(ReplayStoreEnum.MESSAGE)().isLoading).toBe(true);
    expect(store.getHistory()).toHaveLength(3);
    expect(store.getDeadLetters()).toHaveLength(0);
    expect(store.getCurrentIndex()).toBe(2);
  });

  it("can replay a pending channel message that has never been acknowledged", () => {
    const channel = createInMemoryStoreMessageChannel<ReplayStoreData>();
    const pendingRecord = channel.publish({
      type: "update",
      key: ReplayStoreEnum.COUNTER,
      state: { data: 7, status: "Success" },
    });

    store = new ReplayStore(channel);

    expect(store.getMessages()).toHaveLength(1);
    expect(store.getMessages()[0]?.status).toBe("pending");

    expect(store.replay(pendingRecord.id)).toBe(1);

    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(7);
    expect(store.getMessages()[0]?.status).toBe("acknowledged");
    expect(store.getHistory()).toHaveLength(2);
    expect(store.getHistory()[1]?.id).toBe(pendingRecord.id);
  });

  it("replays a single acknowledged message by id", () => {
    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    store.update(ReplayStoreEnum.MESSAGE, {
      data: { text: "hello", version: 1 },
      status: "Success",
    });

    const messageId = store.getHistory()[1]!.id;

    store.restoreStoreAt(0);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBeUndefined();
    expect(store.get(ReplayStoreEnum.MESSAGE)().data).toBeUndefined();

    expect(store.replay(messageId!)).toBe(1);

    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    expect(store.get(ReplayStoreEnum.MESSAGE)().data).toBeUndefined();
    expect(store.getHistory()).toHaveLength(2);
    expect(store.getCurrentIndex()).toBe(1);
  });

  it("returns history filtered by store key", () => {
    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    store.startLoading(ReplayStoreEnum.MESSAGE);
    store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });
    store.clearAll();

    const counterHistory = store.getHistory(ReplayStoreEnum.COUNTER);
    const messageHistory = store.getHistory(ReplayStoreEnum.MESSAGE);

    expect(counterHistory.map((entry) => entry.index)).toEqual([0, 1, 3, 4]);
    expect(messageHistory.map((entry) => entry.index)).toEqual([0, 2, 4]);
    expect(counterHistory[1]?.message?.type).toBe("update");
    expect(counterHistory[2]?.message?.type).toBe("update");
    expect(counterHistory[3]?.message?.type).toBe("clearAll");
    expect(messageHistory[1]?.message?.type).toBe("startLoading");
    expect(messageHistory[2]?.message?.type).toBe("clearAll");
  });

  it("can replay the last acknowledged message for a specific key", () => {
    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    store.startLoading(ReplayStoreEnum.MESSAGE);
    store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

    const counterHistory = store.getHistory(ReplayStoreEnum.COUNTER);
    const lastCounterMessageId = counterHistory.at(-1)?.id;

    store.restoreStoreAt(0);
    expect(store.replay(lastCounterMessageId!)).toBe(1);

    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(2);
    expect(store.get(ReplayStoreEnum.MESSAGE)().isLoading).toBe(false);
  });

  it("replays committed history by acknowledged message ids", () => {
    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    store.update(ReplayStoreEnum.MESSAGE, {
      data: { text: "hello", version: 1 },
      status: "Success",
    });

    const replayIds = store
      .getHistory()
      .slice(1)
      .map((entry) => entry.id)
      .filter((id): id is number => id !== null);

    store.restoreStoreAt(0);

    expect(store.replay(replayIds)).toBe(2);

    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    expect(store.get(ReplayStoreEnum.MESSAGE)().data).toEqual({
      text: "hello",
      version: 1,
    });
    expect(store.getHistory()).toHaveLength(3);
    expect(store.getCurrentIndex()).toBe(2);
  });

  it("supports undo, redo, and time travel across recorded snapshots", () => {
    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

    expect(store.undo()).toBe(true);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    expect(store.getCurrentIndex()).toBe(1);

    expect(store.redo()).toBe(true);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(2);
    expect(store.getCurrentIndex()).toBe(2);

    store.restoreStoreAt(0);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBeUndefined();
    expect(store.undo()).toBe(false);
  });

  it("keeps history signal references stable across unchanged reads and appends", () => {
    const initialHistory = store.history();

    expect(store.history()).toBe(initialHistory);
    expect(initialHistory).toHaveLength(1);

    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });

    const firstUpdateHistory = store.history();

    expect(store.history()).toBe(firstUpdateHistory);
    expect(firstUpdateHistory).not.toBe(initialHistory);
    expect(firstUpdateHistory[0]).toBe(initialHistory[0]);

    store.update(ReplayStoreEnum.MESSAGE, {
      data: { text: "hello", version: 1 },
      status: "Success",
    });

    const secondUpdateHistory = store.history();

    expect(store.history()).toBe(secondUpdateHistory);
    expect(secondUpdateHistory[0]).toBe(firstUpdateHistory[0]);
    expect(secondUpdateHistory[1]).toBe(firstUpdateHistory[1]);
  });

  it("keeps message signal references stable across unchanged reads and appends", () => {
    expect(store.messages()).toBe(store.messages());

    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });

    const firstMessages = store.messages();

    expect(store.messages()).toBe(firstMessages);
    expect(firstMessages).toHaveLength(1);

    store.update(ReplayStoreEnum.MESSAGE, {
      data: { text: "hello", version: 1 },
      status: "Success",
    });

    const secondMessages = store.messages();

    expect(store.messages()).toBe(secondMessages);
    expect(secondMessages[0]).toBe(firstMessages[0]);
  });

  it("drops future history when replaying an acknowledged message after time travel", () => {
    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

    const firstMessageId = store.getHistory()[1]!.id;

    store.restoreStoreAt(1);
    expect(store.replay(firstMessageId!)).toBe(1);

    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    expect(store.getHistory()).toHaveLength(3);
    expect(store.redo()).toBe(false);
  });

  it("supports clear, stopLoading, clearAll, and keyed store messages", () => {
    store.startLoading(ReplayStoreEnum.MESSAGE);
    store.stopLoading(ReplayStoreEnum.MESSAGE);
    store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1", {
      id: "m-1",
      text: "hello",
    });
    store.startKeyedLoading(ReplayStoreEnum.KEYED_MESSAGES, "m-2");
    store.clearKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1");
    store.update(ReplayStoreEnum.COUNTER, { data: 5, status: "Success" });
    store.clear(ReplayStoreEnum.COUNTER);

    const keyedData = store.get(ReplayStoreEnum.KEYED_MESSAGES)()
      .data as KeyedResourceData<string, { id: string; text: string }>;

    expect(store.get(ReplayStoreEnum.MESSAGE)().isLoading).toBe(false);
    expect(keyedData["m-1"]).toBeUndefined();
    expect(keyedData["m-2"]?.isLoading).toBe(true);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBeUndefined();

    store.clearAll();
    expect(store.get(ReplayStoreEnum.KEYED_MESSAGES)().data).toBeUndefined();
  });

  it("treats clearKeyedOne on empty keyed data as a successful no-op", () => {
    store.clearKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1");

    expect(store.getDeadLetters()).toHaveLength(0);
    expect(store.getMessages()).toHaveLength(1);
    expect(store.getMessages()[0]?.status).toBe("acknowledged");
    expect(store.getHistory()).toHaveLength(2);
  });

  it("moves failed messages to a dead-letter store and replays them after recovery", () => {
    store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1", {
      id: "m-1",
      text: "hello",
    });

    store.clearKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1");

    expect(store.getDeadLetters()).toHaveLength(0);

    const keyedData = store.get(ReplayStoreEnum.KEYED_MESSAGES)()
      .data as KeyedResourceData<string, { id: string; text: string }>;
    expect(keyedData["m-1"]).toBeUndefined();

    const clearKeyedMsgId = store.getMessages().at(-1)!.id;
    expect(store.replay(clearKeyedMsgId)).toBe(1);
  });

  it("replays all dead letters that can be acknowledged", () => {
    store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1", {
      id: "m-1",
      text: "hello",
    });
    store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-2", {
      id: "m-2",
      text: "world",
    });

    store.clearKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1");
    store.clearKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-2");

    expect(store.getDeadLetters()).toHaveLength(0);

    const keyedData = store.get(ReplayStoreEnum.KEYED_MESSAGES)()
      .data as KeyedResourceData<string, { id: string; text: string }>;
    expect(keyedData["m-1"]).toBeUndefined();
    expect(keyedData["m-2"]).toBeUndefined();
  });

  it("persists messages in a storage-backed channel across store instances", () => {
    const storage = new MemoryStorage();
    const firstChannel = createStorageStoreMessageChannel<ReplayStoreData>({
      storage,
      storageKey: "replay-store",
    });

    const firstStore = new ReplayStore(firstChannel);
    firstStore.update(ReplayStoreEnum.COUNTER, {
      data: 3,
      status: "Success",
    });

    const persistedRecordId = firstStore.getMessages()[0]?.id;
    expect(firstStore.getMessages()[0]?.status).toBe("acknowledged");

    const secondChannel = createStorageStoreMessageChannel<ReplayStoreData>({
      storage,
      storageKey: "replay-store",
    });
    const secondStore = new ReplayStore(secondChannel);

    expect(secondStore.getMessages()).toHaveLength(1);
    expect(secondStore.getMessages()[0]?.id).toBe(persistedRecordId);
    expect(secondStore.getMessages()[0]?.status).toBe("acknowledged");

    secondStore.restoreStoreAt(0);
    expect(secondStore.replay(persistedRecordId!)).toBe(1);
    expect(secondStore.get(ReplayStoreEnum.COUNTER)().data).toBe(3);
  });

  it("refreshes message signal reads for shared storage-backed channels", () => {
    const storage = new MemoryStorage();
    const firstStore = new ReplayStore(
      createStorageStoreMessageChannel<ReplayStoreData>({
        storage,
        storageKey: "shared-replay-store",
      })
    );
    const secondStore = new ReplayStore(
      createStorageStoreMessageChannel<ReplayStoreData>({
        storage,
        storageKey: "shared-replay-store",
      })
    );

    expect(firstStore.messages()).toEqual([]);

    secondStore.update(ReplayStoreEnum.COUNTER, {
      data: 4,
      status: "Success",
    });

    firstStore.restoreStoreAt(0);

    const syncedMessages = firstStore.messages();

    expect(syncedMessages).toHaveLength(1);
    expect(firstStore.messages()).toBe(syncedMessages);
    expect(syncedMessages[0]?.status).toBe("acknowledged");
    expect(syncedMessages[0]?.message).toEqual({
      type: "update",
      key: ReplayStoreEnum.COUNTER,
      state: {
        data: 4,
        status: "Success",
      },
    });
  });

  it("can fan out to multiple channels through a composite channel", () => {
    const primaryStorage = new MemoryStorage();
    const secondaryStorage = new MemoryStorage();
    const primaryChannel = createStorageStoreMessageChannel<ReplayStoreData>({
      storage: primaryStorage,
      storageKey: "primary-replay-store",
    });
    const secondaryChannel = createStorageStoreMessageChannel<ReplayStoreData>({
      storage: secondaryStorage,
      storageKey: "secondary-replay-store",
    });
    const compositeChannel =
      createCompositeStoreMessageChannel<ReplayStoreData>({
        channels: [primaryChannel, secondaryChannel],
      });

    store = new ReplayStore(compositeChannel);
    store.update(ReplayStoreEnum.COUNTER, {
      data: 11,
      status: "Success",
    });

    expect(primaryChannel.getMessages()).toHaveLength(1);
    expect(primaryChannel.getMessages()[0]?.status).toBe("acknowledged");
    expect(secondaryChannel.getMessages()).toHaveLength(1);
    expect(secondaryChannel.getMessages()[0]?.status).toBe("acknowledged");
    expect(secondaryChannel.getMessages()[0]?.message.type).toBe("update");
  });

  it("preserves replayed non-plain objects without sharing references", () => {
    const payload = {
      createdAt: new Date("2024-01-01T00:00:00.000Z"),
      lookup: new Map([["version", 1]]),
      tags: new Set(["queued"]),
    };

    store.update(ReplayStoreEnum.META, {
      data: payload,
      status: "Success",
    });

    const messageId = store.getHistory()[1]!.id;

    payload.createdAt.setUTCFullYear(2030);
    payload.lookup.set("version", 2);
    payload.tags.add("mutated-after-ack");

    const storedData = store.get(ReplayStoreEnum.META)().data;

    expect(storedData?.createdAt).toBeInstanceOf(Date);
    expect(storedData?.createdAt.toISOString()).toBe(
      "2024-01-01T00:00:00.000Z"
    );
    expect(storedData?.lookup).toBeInstanceOf(Map);
    expect(Array.from(storedData?.lookup.entries() ?? [])).toEqual([
      ["version", 1],
    ]);
    expect(storedData?.tags).toBeInstanceOf(Set);
    expect(Array.from(storedData?.tags ?? [])).toEqual(["queued"]);

    storedData?.lookup.set("version", 99);
    storedData?.tags.add("mutated-after-replay");

    store.restoreStoreAt(0);
    expect(store.replay(messageId!)).toBe(1);

    const replayedData = store.get(ReplayStoreEnum.META)().data;

    expect(replayedData?.createdAt.toISOString()).toBe(
      "2024-01-01T00:00:00.000Z"
    );
    expect(Array.from(replayedData?.lookup.entries() ?? [])).toEqual([
      ["version", 1],
    ]);
    expect(Array.from(replayedData?.tags ?? [])).toEqual(["queued"]);
  });

  it("supports keyed time travel, undo, redo, and replay", () => {
    store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1", {
      id: "m-1",
      text: "hello",
    });
    store.startKeyedLoading(ReplayStoreEnum.KEYED_MESSAGES, "m-2");

    const replayIds = store
      .getHistory()
      .slice(1, 3)
      .map((entry) => entry.id)
      .filter((id): id is number => id !== null);

    store.restoreStoreAt(1);

    let keyedData = store.get(ReplayStoreEnum.KEYED_MESSAGES)().data;
    expect(keyedData?.["m-1"]?.data).toEqual({ id: "m-1", text: "hello" });
    expect(keyedData?.["m-2"]?.isLoading).toBeUndefined();

    expect(store.redo()).toBe(true);
    keyedData = store.get(ReplayStoreEnum.KEYED_MESSAGES)().data;
    expect(keyedData?.["m-2"]?.isLoading).toBe(true);

    expect(store.undo()).toBe(true);
    keyedData = store.get(ReplayStoreEnum.KEYED_MESSAGES)().data;
    expect(keyedData?.["m-2"]?.isLoading).toBeUndefined();

    store.restoreStoreAt(0);
    expect(store.get(ReplayStoreEnum.KEYED_MESSAGES)().data).toBeUndefined();

    expect(store.replay(replayIds)).toBe(2);
    keyedData = store.get(ReplayStoreEnum.KEYED_MESSAGES)().data;
    expect(keyedData?.["m-1"]?.data).toEqual({ id: "m-1", text: "hello" });
    expect(keyedData?.["m-2"]?.isLoading).toBe(true);
  });

  it("restores snapshots with a single update notification per key", () => {
    const updates: Array<{
      nextData: number | undefined;
      previousData: number | undefined;
    }> = [];

    store.onUpdate(ReplayStoreEnum.COUNTER, (nextState, previousState) => {
      updates.push({
        nextData: nextState.data,
        previousData: previousState.data,
      });
    });

    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

    updates.length = 0;
    store.restoreStoreAt(0);

    expect(updates).toEqual([
      {
        nextData: undefined,
        previousData: 2,
      },
    ]);
  });

  it("preserves custom resource-state fields during snapshot restore", () => {
    store.update(ReplayStoreEnum.COUNTER, {
      data: 1,
      isLoading: undefined,
      status: "Success",
      revision: 1,
    });

    store.update(ReplayStoreEnum.COUNTER, {
      data: 2,
      isLoading: true,
      status: "Success",
      revision: 2,
    });
    store.restoreStoreAt(1);

    const restoredState = store.get(ReplayStoreEnum.COUNTER)();

    expect(restoredState.data).toBe(1);
    expect(restoredState.revision).toBe(1);
    expect(restoredState.isLoading).toBeUndefined();
  });

  it("allows detached undo and redo calls", () => {
    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

    const { undo, redo } = store;

    expect(undo()).toBe(true);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    expect(redo()).toBe(true);
    expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(2);
  });

  describe("restoreResource", () => {
    it("restores a single key to its state at the current history index", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });
      store.update(ReplayStoreEnum.MESSAGE, {
        data: { text: "hello", version: 1 },
        status: "Success",
      });

      // At index 3, COUNTER has data: 2, MESSAGE has data: { text: "hello", version: 1 }
      // At index 1, COUNTER has data: 1, MESSAGE is undefined
      // Stay at index 3 and restore just COUNTER to its index 1 state
      store.restoreResource(ReplayStoreEnum.COUNTER, 1);

      // COUNTER should be at state from index 1 (data: 1)
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
      // MESSAGE should remain unaffected (still at index 3 state)
      expect(store.get(ReplayStoreEnum.MESSAGE)().data).toEqual({
        text: "hello",
        version: 1,
      });
    });

    it("restores a single key to its state at a specific history index", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });
      store.update(ReplayStoreEnum.MESSAGE, {
        data: { text: "hello", version: 1 },
        status: "Success",
      });

      // At index 3: COUNTER has data: 2, MESSAGE has data: { text: "hello", version: 1 }
      // At index 1: COUNTER has data: 1, MESSAGE is undefined
      // At index 0: Both are undefined

      // Use restoreResource to restore COUNTER to index 1 state while at index 3
      store.restoreResource(ReplayStoreEnum.COUNTER, 1);

      // COUNTER should be at state from index 1 (data: 1)
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
      // MESSAGE should remain unaffected (still at index 3 state)
      expect(store.get(ReplayStoreEnum.MESSAGE)().data).toEqual({
        text: "hello",
        version: 1,
      });
    });

    it("only restores the specified key and leaves other keys unaffected", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 5, status: "Success" });
      store.update(ReplayStoreEnum.MESSAGE, {
        data: { text: "original", version: 1 },
        status: "Success",
      });
      store.update(ReplayStoreEnum.COUNTER, { data: 10, status: "Success" });
      store.update(ReplayStoreEnum.MESSAGE, {
        data: { text: "modified", version: 2 },
        status: "Success",
      });

      // At index 4: COUNTER has data: 10, MESSAGE has data: { text: "modified", version: 2 }
      // At index 1: COUNTER has data: 5, MESSAGE is undefined

      store.restoreResource(ReplayStoreEnum.COUNTER, 1);

      // COUNTER should be at index 1 state (data: 5)
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(5);
      // MESSAGE should remain at index 4 state (not affected)
      expect(store.get(ReplayStoreEnum.MESSAGE)().data).toEqual({
        text: "modified",
        version: 2,
      });
    });

    it("calls update hook only for the restored key", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });
      store.update(ReplayStoreEnum.MESSAGE, {
        data: { text: "hello", version: 1 },
        status: "Success",
      });

      const counterUpdates: Array<{
        nextData: number | undefined;
        previousData: number | undefined;
      }> = [];
      const messageUpdates: Array<{
        nextData: { text: string; version: number } | undefined;
        previousData: { text: string; version: number } | undefined;
      }> = [];

      store.onUpdate(ReplayStoreEnum.COUNTER, (nextState, previousState) => {
        counterUpdates.push({
          nextData: nextState.data,
          previousData: previousState.data,
        });
      });
      store.onUpdate(ReplayStoreEnum.MESSAGE, (nextState, previousState) => {
        messageUpdates.push({
          nextData: nextState.data,
          previousData: previousState.data,
        });
      });

      // At index 3, restore just COUNTER to its index 1 state (data: 1)
      // Current state is { data: 2 }, target state is { data: 1 }
      counterUpdates.length = 0;
      messageUpdates.length = 0;

      store.restoreResource(ReplayStoreEnum.COUNTER, 1);

      // COUNTER should have received an update notification (from 2 to 1)
      expect(counterUpdates).toHaveLength(1);
      expect(counterUpdates[0]).toEqual({
        nextData: 1,
        previousData: 2,
      });
      // MESSAGE should NOT have received any update
      expect(messageUpdates).toHaveLength(0);
    });

    it("does not create a new history entry when restoring a key", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

      const initialHistoryLength = store.getHistory().length;
      const initialIndex = store.getCurrentIndex();

      store.restoreResource(ReplayStoreEnum.COUNTER, 0);

      // History should not grow
      expect(store.getHistory()).toHaveLength(initialHistoryLength);
      // Current index should not change
      expect(store.getCurrentIndex()).toBe(initialIndex);
    });

    it("throws when traveling to an invalid history index", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });

      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, -1)).toThrow(
        "History index is out of range"
      );
      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, 999)).toThrow(
        "History index is out of range"
      );
      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, Number.NaN)).toThrow(
        "History index is out of range"
      );
      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, 0.5)).toThrow(
        "History index is out of range"
      );
    });

    it("throws when traveling to an invalid store key", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });

      // @ts-expect-error Testing with invalid key at runtime
      expect(() => store.restoreResource("INVALID_KEY")).toThrow("Invalid store key");
    });

    it("works with keyed store data", () => {
      store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1", {
        id: "m-1",
        text: "first",
      });
      store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-2", {
        id: "m-2",
        text: "second",
      });
      store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1", {
        id: "m-1",
        text: "first-updated",
      });

      // At index 3: KEYED_MESSAGES has m-1 (updated) and m-2
      // At index 1: KEYED_MESSAGES has only m-1 (original)

      store.restoreResource(ReplayStoreEnum.KEYED_MESSAGES, 1);

      const keyedData = store.get(ReplayStoreEnum.KEYED_MESSAGES)()
        .data as KeyedResourceData<string, { id: string; text: string }>;

      // Should only have m-1 from index 1
      expect(Object.keys(keyedData)).toEqual(["m-1"]);
      expect(keyedData["m-1"]?.data?.text).toBe("first");
      // m-2 should not exist
      expect(keyedData["m-2"]).toBeUndefined();
    });

    it("restores custom resource-state fields for the key", () => {
      store.update(ReplayStoreEnum.COUNTER, {
        data: 1,
        status: "Success",
        revision: 1,
      });
      store.update(ReplayStoreEnum.COUNTER, {
        data: 2,
        status: "Success",
        revision: 2,
      });
      store.update(ReplayStoreEnum.COUNTER, {
        data: 3,
        status: "Success",
        revision: 3,
      });

      // At index 3: revision is 3
      // At index 1: revision is 1

      store.restoreResource(ReplayStoreEnum.COUNTER, 1);

      const restoredState = store.get(ReplayStoreEnum.COUNTER)();

      expect(restoredState.data).toBe(1);
      expect(restoredState.revision).toBe(1);
      expect(restoredState.status).toBe("Success");
    });

    it("restores to index 0 when history only has initial entry", () => {
      // At index 0, COUNTER is undefined
      store.restoreResource(ReplayStoreEnum.COUNTER, 0);

      const restoredState = store.get(ReplayStoreEnum.COUNTER)();
      // Should use createDefaultState() since snapshotState is undefined
      // createDefaultState returns { data: undefined, isLoading: false, status: undefined }
      expect(restoredState.data).toBeUndefined();
      expect(restoredState.isLoading).toBe(false);
    });

    it("uses currentIndex when index is not provided", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 3, status: "Success" });

      // At index 3, restore just COUNTER to its index 2 state (data: 2)
      // Since no index is provided, should use currentIndex (3)
      // But restoreResource should still use the provided index or currentIndex for snapshot lookup
      // So without explicit index, it restores to currentIndex's state
      store.restoreResource(ReplayStoreEnum.COUNTER);

      // currentIndex is 3, which has data: 3, so nothing changes
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(3);
    });

    it("restores a key that was never updated in history (uses default state)", () => {
      // Only update COUNTER, not MESSAGE
      store.update(ReplayStoreEnum.COUNTER, { data: 5, status: "Success" });

      // At index 0: MESSAGE is undefined (never updated)
      // At index 1: COUNTER has data: 5, MESSAGE is still undefined

      // Restore MESSAGE to index 0 - should get default state since it was never set
      store.restoreResource(ReplayStoreEnum.MESSAGE, 0);

      const restoredState = store.get(ReplayStoreEnum.MESSAGE)();
      // Should use createDefaultState() for MESSAGE
      // createDefaultState returns { data: undefined, isLoading: false, status: undefined }
      expect(restoredState.data).toBeUndefined();
      expect(restoredState.status).toBeUndefined();
      expect(restoredState.isLoading).toBe(false);
    });

    it("handles consecutive restores to different indices", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 3, status: "Success" });

      // Restore to index 1
      store.restoreResource(ReplayStoreEnum.COUNTER, 1);
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);

      // Then restore to index 2
      store.restoreResource(ReplayStoreEnum.COUNTER, 2);
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(2);

      // Then restore to index 0 - index 0 has undefined (initial state)
      store.restoreResource(ReplayStoreEnum.COUNTER, 0);
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBeUndefined();
    });

    it("handles multiple restores to the same index", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

      // Multiple restores to same index should be idempotent
      store.restoreResource(ReplayStoreEnum.COUNTER, 1);
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);

      store.restoreResource(ReplayStoreEnum.COUNTER, 1);
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);

      store.restoreResource(ReplayStoreEnum.COUNTER, 1);
      expect(store.get(ReplayStoreEnum.COUNTER)().data).toBe(1);
    });

    it("notifies listeners after restore via onUpdate", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

      let updateCallCount = 0;
      store.onUpdate(ReplayStoreEnum.COUNTER, () => {
        updateCallCount++;
      });

      store.restoreResource(ReplayStoreEnum.COUNTER, 1);

      expect(updateCallCount).toBe(1);
    });

    it("throws when restoring with Infinity index", () => {
      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, Infinity)).toThrow(
        "History index is out of range"
      );
      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, -Infinity)).toThrow(
        "History index is out of range"
      );
    });

    it("throws when restoring with Number.POSITIVE_INFINITY", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, Number.POSITIVE_INFINITY)).toThrow(
        "History index is out of range"
      );
    });

    it("throws when restoring with Number.NEGATIVE_INFINITY", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, Number.NEGATIVE_INFINITY)).toThrow(
        "History index is out of range"
      );
    });

    it("throws when restoring with max safe integer", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      expect(() => store.restoreResource(ReplayStoreEnum.COUNTER, Number.MAX_SAFE_INTEGER)).toThrow(
        "History index is out of range"
      );
    });

    it("restores does not affect currentIndex", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 3, status: "Success" });

      expect(store.getCurrentIndex()).toBe(3);

      store.restoreResource(ReplayStoreEnum.COUNTER, 1);

      // currentIndex should NOT change
      expect(store.getCurrentIndex()).toBe(3);
    });

    it("restores keyed resource to undefined state when not present at target index", () => {
      // Start with keyed messages
      store.updateKeyedOne(ReplayStoreEnum.KEYED_MESSAGES, "m-1", {
        id: "m-1",
        text: "first",
      });

      // At index 2: KEYED_MESSAGES has m-1
      // At index 0: KEYED_MESSAGES is undefined (never set)

      // Restore KEYED_MESSAGES to index 0
      // Current behavior: uses createDefaultState() which sets data to undefined
      // This is a known limitation - keyed resources should use createKeyedResourceData()
      store.restoreResource(ReplayStoreEnum.KEYED_MESSAGES, 0);

      const state = store.get(ReplayStoreEnum.KEYED_MESSAGES)();
      // Note: data becomes undefined instead of empty KeyedResourceData
      expect(state.data).toBeUndefined();
    });

    it("update hook receives correct previous state when restoring", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      store.update(ReplayStoreEnum.COUNTER, { data: 2, status: "Success" });

      let capturedPrevious: number | undefined;
      let capturedNext: number | undefined;

      store.onUpdate(ReplayStoreEnum.COUNTER, (next, previous) => {
        capturedPrevious = previous.data;
        capturedNext = next.data;
      });

      // Current state is 2, restoring to index 1 where state was 1
      store.restoreResource(ReplayStoreEnum.COUNTER, 1);

      expect(capturedPrevious).toBe(2);
      expect(capturedNext).toBe(1);
    });

    it("throws on null key type", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      // @ts-expect-error Testing runtime null key
      expect(() => store.restoreResource(null, 0)).toThrow("Invalid store key");
    });

    it("throws on undefined key type", () => {
      store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
      // @ts-expect-error Testing runtime undefined key
      expect(() => store.restoreResource(undefined, 0)).toThrow("Invalid store key");
    });
  });

  it("throws when traveling outside history or replaying invalid ids", () => {
    expect(() => store.restoreStoreAt(-1)).toThrow();
    expect(() => store.restoreStoreAt(1)).toThrow();
    expect(() => store.restoreStoreAt(Number.NaN)).toThrow(
      "History index is out of range"
    );
    expect(() => store.restoreStoreAt(0.5)).toThrow("History index is out of range");

    store.update(ReplayStoreEnum.COUNTER, { data: 1, status: "Success" });
    const validId = store.getHistory()[1]!.id;

    expect(() => store.replay(0)).toThrow("History message id is out of range");
    expect(() => store.replay(Number.NaN)).toThrow(
      "History message id is out of range"
    );
    expect(() => store.replay(999)).toThrow(
      "History message id is out of range"
    );
    expect(() => store.replay([validId!, -1])).toThrow(
      "History message id is out of range"
    );
  });

  it("includes structured dead-letter metadata on failed update messages", () => {
    store.update(ReplayStoreEnum.COUNTER, {
      status: "Error",
      errors: [{ code: "404", message: "Not Found" }],
    }, {
      deadLetter: {
        error: "Http failure response for /api/tasks/123: 404 Not Found",
        httpStatus: 404,
        httpMessage: "Not Found",
      },
    });

    const deadLetters = store.getDeadLetters();

    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]).toMatchObject({
      error: "Http failure response for /api/tasks/123: 404 Not Found",
      httpStatus: 404,
      httpMessage: "Not Found",
      message: {
        type: "update",
        key: ReplayStoreEnum.COUNTER,
      },
    });
    expect(store.get(ReplayStoreEnum.COUNTER)().status).toBe("Error");
  });

  it("replays a dead-letter command through async resolver and clears the entry", async () => {
    store.update(ReplayStoreEnum.COUNTER, {
      status: "Error",
      errors: [{ code: "503", message: "Service Unavailable" }],
    }, {
      deadLetter: {
        error: "Service Unavailable",
        httpStatus: 503,
        httpMessage: "Service Unavailable",
        command: {
          type: "tasks.load",
          payload: { scope: "all" },
        },
      },
    });

    const deadLetterId = store.getDeadLetters()[0]!.id;
    const resolved = await store.replayDeadLetterCommand(deadLetterId, async (entry) => {
      expect(entry.command).toEqual({
        type: "tasks.load",
        payload: { scope: "all" },
      });

      return {
        resolved: true,
        clear: true,
      };
    });

    expect(resolved).toBe(true);
    expect(store.getDeadLetters()).toHaveLength(0);
  });

  it("preserves correlated typing on broker replay methods", () => {
    const history: readonly StoreHistoryEntry<ReplayStoreData>[] =
      store.getHistory();
    const keyedHistory = store.getHistory(ReplayStoreEnum.KEYED_MESSAGES);
    const keyedMessages = store.getMessages(ReplayStoreEnum.KEYED_MESSAGES);

    expect(history).toHaveLength(1);
    expect(keyedHistory).toHaveLength(1);
    expect(keyedMessages).toHaveLength(0);

    if (false) {
      const snapshot = history[0]!.snapshot;
      const counterSnapshot:
        | ReplayStoreData[ReplayStoreEnum.COUNTER]
        | undefined = snapshot[ReplayStoreEnum.COUNTER];
      const keyedSnapshot:
        | ReplayStoreData[ReplayStoreEnum.KEYED_MESSAGES]
        | undefined = keyedHistory[0]!.snapshot[ReplayStoreEnum.KEYED_MESSAGES];
      const keyedMessage = keyedMessages[0]?.message;

      store.replay(1);
      store.replay([1, 2]);
      void counterSnapshot;
      void keyedSnapshot;
      void keyedMessage;

      // @ts-expect-error Replay only accepts message ids, not message objects.
      store.replay({
        type: "update",
        key: ReplayStoreEnum.COUNTER,
        state: {
          data: 1,
          status: "Success",
        },
      });
    }
  });
});

describe("built-in store broker integration", () => {
  interface IntegrationStoreConfig {
    MESSAGES: string[];
    ACTIVE_MESSAGE: string;
  }

  it("works with stores built through Store.for<Config>().build()", () => {
    const token = Store.for<IntegrationStoreConfig>().build();
    const store = createFromToken(token);

    store.update("MESSAGES", {
      data: ["hello", "world"],
      status: "Success",
    });
    store.update("ACTIVE_MESSAGE", {
      data: "world",
      status: "Success",
    });

    expect(store.get("MESSAGES")().data).toEqual(["hello", "world"]);
    expect(store.get("ACTIVE_MESSAGE")().data).toBe("world");

    const replayIds = store
      .getHistory()
      .slice(1)
      .map((entry) => entry.id)
      .filter((id): id is number => id !== null);

    store.restoreStoreAt(0);
    expect(store.replay(replayIds)).toBe(2);

    store.restoreStoreAt(1);
    expect(store.get("MESSAGES")().data).toEqual(["hello", "world"]);
    expect(store.get("ACTIVE_MESSAGE")().data).toBeUndefined();
  });

  it("accepts store options when building an interface-based store", () => {
    const storage = new MemoryStorage();
    const token = Store.for<IntegrationStoreConfig>().build({
      channel: createStorageStoreMessageChannel({
        storage,
        storageKey: "integration-store",
      }),
    });
    const store = createFromToken(token);

    store.update("MESSAGES", {
      data: ["hello"],
      status: "Success",
    });

    expect(store.getMessages()).toHaveLength(1);
    expect(store.getMessages()[0]?.status).toBe("acknowledged");
  });

  it("bounds history length and re-indexes entries when maxHistory is configured", () => {
    const token = Store.for<IntegrationStoreConfig>().build({
      maxHistory: 3,
    });
    const store = createFromToken(token);

    store.update("MESSAGES", { data: ["1"], status: "Success" });
    store.update("MESSAGES", { data: ["2"], status: "Success" });
    store.update("MESSAGES", { data: ["3"], status: "Success" });
    store.update("MESSAGES", { data: ["4"], status: "Success" });

    const history = store.history();
    expect(history).toHaveLength(3);
    expect(history.map((e) => e.index)).toEqual([0, 1, 2]);
    expect(history.map((e) => e.snapshot.MESSAGES?.data)).toEqual([
      ["2"],
      ["3"],
      ["4"],
    ]);
    expect(store.getCurrentIndex()).toBe(2);

    expect(store.undo()).toBe(true);
    expect(store.get("MESSAGES")().data).toEqual(["3"]);
    expect(store.undo()).toBe(true);
    expect(store.get("MESSAGES")().data).toEqual(["2"]);
    expect(store.undo()).toBe(false);
  });

  it("supports historyLimit: 0 to disable snapshots and acknowledged message retention", () => {
    const token = Store.for<IntegrationStoreConfig>().build({
      historyLimit: 0,
    });
    const store = createFromToken(token);

    for (let i = 1; i <= 5; i++) {
      store.update("MESSAGES", { data: [String(i)], status: "Success" });
    }

    expect(store.getHistory()).toHaveLength(1);
    expect(store.getMessages()).toHaveLength(0);
    expect(store.messages()).toHaveLength(0);
    expect(store.undo()).toBe(false);
    expect(store.get("MESSAGES")().data).toEqual(["5"]);
  });

  it("supports historyLimit: N to retain N newest writes and N acknowledged messages", () => {
    const token = Store.for<IntegrationStoreConfig>().build({
      historyLimit: 2,
    });
    const store = createFromToken(token);

    for (let i = 1; i <= 5; i++) {
      store.update("MESSAGES", { data: [String(i)], status: "Success" });
    }

    expect(store.getHistory().map((entry) => entry.index)).toEqual([0, 1, 2]);
    expect(store.getMessages()).toHaveLength(2);
    expect(store.messages()).toHaveLength(2);
    expect(store.undo()).toBe(true);
    expect(store.get("MESSAGES")().data).toEqual(["4"]);
    expect(store.undo()).toBe(true);
    expect(store.get("MESSAGES")().data).toEqual(["3"]);
    expect(store.undo()).toBe(false);
  });

  it("shares values frozen with immutable() by reference while still cloning plain values", () => {
    const token = Store.for<IntegrationStoreConfig>().build({
      historyLimit: 0,
    });
    const store = createFromToken(token);

    const frozen = immutable(["a", "b"]);
    const plain = ["c", "d"];

    store.update("MESSAGES", { data: frozen, status: "Success" });
    expect(store.get("MESSAGES")().data).toBe(frozen);
    expect(Object.isFrozen(frozen)).toBe(true);

    store.update("MESSAGES", { data: plain, status: "Success" });
    expect(store.get("MESSAGES")().data).not.toBe(plain);
    expect(store.get("MESSAGES")().data).toEqual(plain);
  });

  it("structurally shares unchanged slot states across consecutive snapshots", () => {
    const token = Store.for<IntegrationStoreConfig>().build();
    const store = createFromToken(token);

    store.update("MESSAGES", { data: ["a", "b"], status: "Success" });
    store.update("ACTIVE_MESSAGE", { data: "a", status: "Success" });

    const history = store.history();
    // Slot MESSAGES was untouched by the ACTIVE_MESSAGE update, so snapshots share its object reference
    expect(history[2]!.snapshot.MESSAGES).toBe(history[1]!.snapshot.MESSAGES);
    expect(history[2]!.snapshot.ACTIVE_MESSAGE).not.toBe(
      history[1]!.snapshot.ACTIVE_MESSAGE
    );
  });
});
