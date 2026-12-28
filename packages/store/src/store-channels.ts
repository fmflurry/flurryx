import type { StoreDataShape, StoreKey } from "./types";
import type { StoreMessage, StoreMessageStatus } from "./store-messages";
import type { StoreDeadLetterMeta } from "./store-dead-letter";
import { cloneValue } from "./store-clone";

/**
 * Persisted broker message record stored in the active message channel.
 *
 * Message ids are allocated when the message is first published and remain stable
 * across acknowledgement, replay, and dead-letter transitions.
 */
export interface StoreMessageRecord<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> {
  /** Stable message id used by `replay(...)` and dead-letter recovery APIs. */
  readonly id: number;
  /** Published store message payload. */
  readonly message: StoreMessage<TData, TKey>;
  /** Latest delivery status stored by the broker channel. */
  readonly status: StoreMessageStatus;
  /** Number of delivery attempts made for this message. */
  readonly attempts: number;
  /** Timestamp when the message was first published to the channel. */
  readonly createdAt: number;
  /** Timestamp of the most recent delivery attempt. */
  readonly lastAttemptedAt: number | null;
  /** Timestamp of the most recent successful acknowledgement, if any. */
  readonly acknowledgedAt: number | null;
  /** Last recorded delivery error, or `null` when the latest attempt succeeded. */
  readonly error: string | null;
  /** Optional dead-letter metadata attached by the publisher. */
  readonly deadLetter: StoreDeadLetterMeta | null;
}

/** Minimal string-based storage adapter used by storage-backed message channels. */
export interface StoreMessageChannelStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Pluggable persistence channel used by the broker to store published messages.
 *
 * The default channel is in-memory, but storage-backed or custom providers can be
 * supplied to keep messages available across refreshes or offline sessions.
 */
export interface StoreMessageChannel<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> {
  /** Stores a newly published message and allocates its stable message id. */
  publish(message: StoreMessage<TData, TKey>): StoreMessageRecord<TData, TKey>;
  /** Reads a single persisted message record by id. */
  getMessage(id: number): StoreMessageRecord<TData, TKey> | undefined;
  /** Reads every persisted message record from the channel. */
  getMessages(): readonly StoreMessageRecord<TData, TKey>[];
  /** Persists a new state for an existing message record. */
  saveMessage(entry: StoreMessageRecord<TData, TKey>): void;
}

/** Optional store configuration used to override the default in-memory message channel. */
export interface StoreMessageChannelOptions<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> {
  readonly channel?: StoreMessageChannel<TData, TKey>;
}

/** Options for {@link createInMemoryStoreMessageChannel}. */
export interface InMemoryStoreMessageChannelOptions {
  /**
   * Optional maximum number of messages to retain (must be >= 1).
   * When exceeded, the oldest messages are evicted in O(1).
   */
  readonly maxMessages?: number;
  /**
   * Optional maximum number of acknowledged message records to retain, newest first.
   * Pending and dead-letter records are always kept. Pass `0` to evict all acknowledged records.
   */
  readonly limit?: number;
}

/** Options for {@link createCompositeStoreMessageChannel}. The first channel is the primary (reads + id allocation); replicas receive all writes. */
export interface CompositeStoreMessageChannelOptions<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> {
  readonly channels: readonly StoreMessageChannel<TData, TKey>[];
}

/** Options for {@link createStorageStoreMessageChannel}. Provide a custom storage adapter, key, and optional serialize/deserialize hooks. */
export interface StorageStoreMessageChannelOptions<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> {
  readonly storage: StoreMessageChannelStorage;
  readonly storageKey: string;
  /**
   * Optional maximum number of messages to persist (must be >= 1).
   * When exceeded, the oldest messages are evicted before writing.
   */
  readonly maxMessages?: number;
  readonly serialize?: (
    state: PersistedStoreMessageChannelState<TData, TKey>
  ) => string;
  readonly deserialize?: (
    value: string
  ) => PersistedStoreMessageChannelState<TData, TKey>;
}

/** Options for {@link createLocalStorageStoreMessageChannel} and {@link createSessionStorageStoreMessageChannel}. Storage defaults to the browser global. */
export interface BrowserStorageStoreMessageChannelOptions<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> extends Omit<StorageStoreMessageChannelOptions<TData, TKey>, "storage"> {
  readonly storage?: StoreMessageChannelStorage;
}

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

interface PersistedStoreMessageChannelState<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
> {
  readonly nextId: number;
  readonly messages: readonly StoreMessageRecord<TData, TKey>[];
}

type SerializedStoreMessageChannelValue =
  | null
  | boolean
  | number
  | string
  | readonly SerializedStoreMessageChannelValue[]
  | { readonly [key: string]: SerializedStoreMessageChannelValue }
  | {
      readonly __flurryxType: "undefined";
    }
  | {
      readonly __flurryxType: "date";
      readonly value: string;
    }
  | {
      readonly __flurryxType: "array";
      readonly values: readonly SerializedStoreMessageChannelValue[];
    }
  | {
      readonly __flurryxType: "set";
      readonly values: readonly SerializedStoreMessageChannelValue[];
    }
  | {
      readonly __flurryxType: "map";
      readonly entries: readonly [
        SerializedStoreMessageChannelValue,
        SerializedStoreMessageChannelValue
      ][];
    }
  | {
      readonly __flurryxType: "object";
      readonly entries: readonly [string, SerializedStoreMessageChannelValue][];
    };

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

function serializeStoreMessageChannelValue(
  value: unknown
): SerializedStoreMessageChannelValue {
  if (value === undefined) {
    return { __flurryxType: "undefined" };
  }

  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    const length = value.length;
    const out = new Array<SerializedStoreMessageChannelValue>(length);
    for (let i = 0; i < length; i++) {
      out[i] = serializeStoreMessageChannelValue(value[i]);
    }
    return out;
  }

  if (value instanceof Date) {
    return {
      __flurryxType: "date",
      value: value.toISOString(),
    };
  }

  if (value instanceof Map) {
    const entries: [
      SerializedStoreMessageChannelValue,
      SerializedStoreMessageChannelValue
    ][] = [];
    for (const [key, entryValue] of value) {
      entries.push([
        serializeStoreMessageChannelValue(key),
        serializeStoreMessageChannelValue(entryValue),
      ]);
    }
    return {
      __flurryxType: "map",
      entries,
    };
  }

  if (value instanceof Set) {
    const values: SerializedStoreMessageChannelValue[] = [];
    for (const entryValue of value) {
      values.push(serializeStoreMessageChannelValue(entryValue));
    }
    return {
      __flurryxType: "set",
      values,
    };
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    // Escape objects that literally carry a "__flurryxType" property so they cannot collide with tags
    if (Object.prototype.hasOwnProperty.call(record, "__flurryxType")) {
      return {
        __flurryxType: "object",
        entries: Object.entries(record).map(([key, entryValue]) => [
          key,
          serializeStoreMessageChannelValue(entryValue),
        ]),
      };
    }

    const keys = Object.keys(record);
    const out: Record<string, SerializedStoreMessageChannelValue> = {};
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      out[key] = serializeStoreMessageChannelValue(record[key]);
    }
    return out;
  }

  throw new Error("Store message channel cannot serialize this value");
}

function deserializeStoreMessageChannelValue(
  value: SerializedStoreMessageChannelValue
): unknown {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    const length = value.length;
    const out = new Array<unknown>(length);
    for (let i = 0; i < length; i++) {
      out[i] = deserializeStoreMessageChannelValue(value[i]!);
    }
    return out;
  }

  const record = value as Record<string, unknown>;
  const tag = record["__flurryxType"];

  if (typeof tag === "string") {
    switch (tag) {
      case "undefined":
        return undefined;
      case "date":
        return new Date(record["value"] as string);
      case "array":
        return (
          record["values"] as readonly SerializedStoreMessageChannelValue[]
        ).map((entryValue) => deserializeStoreMessageChannelValue(entryValue));
      case "set":
        return new Set(
          (
            record["values"] as readonly SerializedStoreMessageChannelValue[]
          ).map((entryValue) => deserializeStoreMessageChannelValue(entryValue))
        );
      case "map":
        return new Map(
          (
            record["entries"] as readonly [
              SerializedStoreMessageChannelValue,
              SerializedStoreMessageChannelValue
            ][]
          ).map(([key, entryValue]) => [
            deserializeStoreMessageChannelValue(key),
            deserializeStoreMessageChannelValue(entryValue),
          ])
        );
      case "object": {
        const result: Record<string, unknown> = {};
        const entries = record["entries"] as readonly [
          string,
          SerializedStoreMessageChannelValue
        ][];
        for (let i = 0; i < entries.length; i++) {
          const [key, entryValue] = entries[i]!;
          result[key] = deserializeStoreMessageChannelValue(entryValue);
        }
        return result;
      }
    }
  }

  const result: Record<string, unknown> = {};
  const keys = Object.keys(record);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    result[key] = deserializeStoreMessageChannelValue(
      record[key] as SerializedStoreMessageChannelValue
    );
  }
  return result;
}

function defaultSerializeStoreMessageChannelState<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData>
>(state: PersistedStoreMessageChannelState<TData, TKey>): string {
  return JSON.stringify(serializeStoreMessageChannelValue(state));
}

function defaultDeserializeStoreMessageChannelState<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData>
>(value: string): PersistedStoreMessageChannelState<TData, TKey> {
  return deserializeStoreMessageChannelValue(
    JSON.parse(value) as SerializedStoreMessageChannelValue
  ) as PersistedStoreMessageChannelState<TData, TKey>;
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function normalizeStoreMessageChannelState<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData>
>(
  state: PersistedStoreMessageChannelState<TData, TKey>
): PersistedStoreMessageChannelState<TData, TKey> {
  const maxId = state.messages.reduce(
    (currentMax, entry) => Math.max(currentMax, entry.id),
    0
  );

  return {
    nextId: Math.max(state.nextId, maxId + 1),
    messages: state.messages.map((entry) => cloneValue(entry)),
  };
}

export function createInitialStoreMessageRecord<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData>
>(
  id: number,
  message: StoreMessage<TData, TKey>,
  clock: () => number = Date.now
): StoreMessageRecord<TData, TKey> {
  return {
    id,
    message: cloneValue(message),
    status: "pending",
    attempts: 0,
    createdAt: clock(),
    lastAttemptedAt: null,
    acknowledgedAt: null,
    error: null,
    deadLetter: null,
  };
}

function isQuotaExceededError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.code === 22 ||
      error.code === 1014 ||
      error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED")
  );
}

function resolveGlobalStorage(
  name: "localStorage" | "sessionStorage"
): StoreMessageChannelStorage {
  const storage = globalThis[name];
  if (!storage) {
    throw new Error(`${name} is not available in this environment`);
  }

  return storage as StoreMessageChannelStorage;
}

// ---------------------------------------------------------------------------
// Channel factories
// ---------------------------------------------------------------------------

/**
 * Creates an in-memory message channel backed by a `Map` for O(1) publish, lookup,
 * and update. Messages are lost on page refresh. This is the default channel when
 * no `channel` option is provided.
 */
export function createInMemoryStoreMessageChannel<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
>(
  options?: InMemoryStoreMessageChannelOptions
): StoreMessageChannel<TData, TKey> {
  const maxMessages =
    options?.maxMessages !== undefined && options.maxMessages >= 1
      ? Math.floor(options.maxMessages)
      : undefined;
  const limit =
    options?.limit !== undefined && options.limit >= 0
      ? Math.floor(options.limit)
      : Infinity;
  const messagesById = new Map<number, StoreMessageRecord<TData, TKey>>();
  let nextId = 1;

  function enforceMaxMessages(): void {
    if (maxMessages !== undefined) {
      while (messagesById.size > maxMessages) {
        const oldestKey = messagesById.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        messagesById.delete(oldestKey);
      }
    }

    if (limit !== Infinity) {
      let acknowledgedCount = 0;
      for (const entry of messagesById.values()) {
        if (entry.status === "acknowledged") {
          acknowledgedCount += 1;
        }
      }
      let extra = acknowledgedCount - limit;
      if (extra > 0) {
        for (const [id, entry] of messagesById.entries()) {
          if (entry.status === "acknowledged" && extra > 0) {
            messagesById.delete(id);
            extra -= 1;
          }
        }
      }
    }
  }

  return {
    publish(message) {
      const record = createInitialStoreMessageRecord(nextId++, message);
      messagesById.set(record.id, record);
      enforceMaxMessages();
      return cloneValue(record);
    },
    getMessage(id) {
      const record = messagesById.get(id);
      return record ? cloneValue(record) : undefined;
    },
    getMessages() {
      const result = new Array<StoreMessageRecord<TData, TKey>>(
        messagesById.size
      );
      let i = 0;
      for (const entry of messagesById.values()) {
        result[i++] = cloneValue(entry);
      }
      return result;
    },
    saveMessage(entry) {
      const record = cloneValue(entry);
      messagesById.set(record.id, record);
      enforceMaxMessages();
      nextId = Math.max(nextId, record.id + 1);
    },
  };
}

/**
 * Creates a message channel backed by a custom storage adapter.
 * Messages are serialized and persisted via the provided `storage` object.
 * When the storage quota is exceeded, the oldest messages are evicted automatically.
 *
 * @param options - Storage adapter, key, and optional serialize/deserialize hooks.
 */
export function createStorageStoreMessageChannel<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
>(
  options: StorageStoreMessageChannelOptions<TData, TKey>
): StoreMessageChannel<TData, TKey> {
  const serialize =
    options.serialize ?? defaultSerializeStoreMessageChannelState<TData, TKey>;
  const deserialize =
    options.deserialize ??
    defaultDeserializeStoreMessageChannelState<TData, TKey>;
  const maxMessages =
    options.maxMessages !== undefined && options.maxMessages >= 1
      ? Math.floor(options.maxMessages)
      : undefined;

  // Cache parsed state keyed by the raw serialized string so consecutive reads/writes
  // avoid re-parsing JSON while still picking up external writes in shared storage.
  let cachedRaw: string | null | undefined = undefined;
  let cachedState: PersistedStoreMessageChannelState<TData, TKey> | null = null;

  function readState(): PersistedStoreMessageChannelState<TData, TKey> {
    const rawState = options.storage.getItem(options.storageKey);
    if (rawState === null) {
      cachedRaw = null;
      cachedState = { nextId: 1, messages: [] };
      return cachedState;
    }

    if (rawState === cachedRaw && cachedState !== null) {
      return cachedState;
    }

    try {
      const parsed = normalizeStoreMessageChannelState(deserialize(rawState));
      cachedRaw = rawState;
      cachedState = parsed;
      return parsed;
    } catch {
      cachedRaw = rawState;
      cachedState = { nextId: 1, messages: [] };
      return cachedState;
    }
  }

  function tryPersist(
    nextId: number,
    messages: readonly StoreMessageRecord<TData, TKey>[]
  ): boolean {
    const candidate: PersistedStoreMessageChannelState<TData, TKey> = {
      nextId,
      messages,
    };
    const serialized = serialize(candidate);
    try {
      options.storage.setItem(options.storageKey, serialized);
      cachedRaw = serialized;
      cachedState = candidate;
      return true;
    } catch (error: unknown) {
      if (!isQuotaExceededError(error)) {
        throw error;
      }
      return false;
    }
  }

  function writeState(
    state: PersistedStoreMessageChannelState<TData, TKey>
  ): void {
    const boundedMessages =
      maxMessages !== undefined && state.messages.length > maxMessages
        ? state.messages.slice(state.messages.length - maxMessages)
        : state.messages;
    const maxId = boundedMessages.reduce(
      (currentMax, entry) => Math.max(currentMax, entry.id),
      0
    );
    const nextId = Math.max(state.nextId, maxId + 1);

    if (tryPersist(nextId, boundedMessages)) {
      return;
    }

    if (boundedMessages.length === 0) {
      // Surface the original quota error when even an empty state cannot be written
      options.storage.setItem(
        options.storageKey,
        serialize({ nextId, messages: [] })
      );
      return;
    }

    // Exponentially evict oldest messages (1, 2, 4, 8, ...) for O(log M) quota recovery
    let remaining = boundedMessages;
    let evictCount = 1;
    while (remaining.length > 0) {
      const drop = Math.min(evictCount, remaining.length);
      remaining = remaining.slice(drop);
      if (remaining.length === 0) {
        break;
      }
      if (tryPersist(nextId, remaining)) {
        return;
      }
      evictCount *= 2;
    }

    // Before giving up on all messages, try keeping just the newest message
    const newest = boundedMessages[boundedMessages.length - 1];
    if (newest && boundedMessages.length > 1 && tryPersist(nextId, [newest])) {
      return;
    }

    // All messages evicted — write empty state
    const emptyState: PersistedStoreMessageChannelState<TData, TKey> = {
      nextId,
      messages: [],
    };
    const serializedEmpty = serialize(emptyState);
    options.storage.setItem(options.storageKey, serializedEmpty);
    cachedRaw = serializedEmpty;
    cachedState = emptyState;
  }

  return {
    publish(message) {
      const state = readState();
      const record = createInitialStoreMessageRecord(state.nextId, message);

      writeState({
        nextId: state.nextId + 1,
        messages: [...state.messages, record],
      });

      return cloneValue(record);
    },
    getMessage(id) {
      const messages = readState().messages;
      for (let i = messages.length - 1; i >= 0; i--) {
        const entry = messages[i]!;
        if (entry.id === id) {
          return cloneValue(entry);
        }
      }
      return undefined;
    },
    getMessages() {
      const messages = readState().messages;
      const result = new Array<StoreMessageRecord<TData, TKey>>(messages.length);
      for (let i = 0; i < messages.length; i++) {
        result[i] = cloneValue(messages[i]!);
      }
      return result;
    },
    saveMessage(entry) {
      const state = readState();
      const record = cloneValue(entry);
      const messages = state.messages;

      // Fast path: most saveMessage calls update the latest published record
      let existingIndex = -1;
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]!.id === record.id) {
          existingIndex = i;
          break;
        }
      }

      if (existingIndex === -1) {
        writeState({
          nextId: Math.max(state.nextId, record.id + 1),
          messages: [...messages, record],
        });
        return;
      }

      const nextMessages = messages.slice();
      nextMessages[existingIndex] = record;

      writeState({
        nextId: Math.max(state.nextId, record.id + 1),
        messages: nextMessages,
      });
    },
  };
}

/**
 * Creates a message channel backed by `localStorage`.
 * Messages survive page refreshes and browser restarts (same-origin only).
 *
 * @param options - Storage key and optional serialize/deserialize hooks.
 */
export function createLocalStorageStoreMessageChannel<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
>(
  options: BrowserStorageStoreMessageChannelOptions<TData, TKey>
): StoreMessageChannel<TData, TKey> {
  return createStorageStoreMessageChannel({
    ...options,
    storage: options.storage ?? resolveGlobalStorage("localStorage"),
  });
}

/**
 * Creates a message channel backed by `sessionStorage`.
 * Messages survive page refreshes but are lost when the browser tab closes.
 *
 * @param options - Storage key and optional serialize/deserialize hooks.
 */
export function createSessionStorageStoreMessageChannel<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
>(
  options: BrowserStorageStoreMessageChannelOptions<TData, TKey>
): StoreMessageChannel<TData, TKey> {
  return createStorageStoreMessageChannel({
    ...options,
    storage: options.storage ?? resolveGlobalStorage("sessionStorage"),
  });
}

/**
 * Creates a composite message channel that fans out writes to multiple channels.
 * The first channel is the primary (handles reads and id allocation); all channels receive writes.
 *
 * @param options - Array of channels. Must contain at least one.
 */
export function createCompositeStoreMessageChannel<
  TData extends StoreDataShape<TData>,
  TKey extends StoreKey<TData> = StoreKey<TData>
>(
  options: CompositeStoreMessageChannelOptions<TData, TKey>
): StoreMessageChannel<TData, TKey> {
  if (options.channels.length === 0) {
    throw new Error(
      "createCompositeStoreMessageChannel: 'channels' option must contain at least one channel"
    );
  }

  const primaryChannel = options.channels[0]!;
  const replicaChannels = options.channels.slice(1);

  return {
    publish(message) {
      const record = primaryChannel.publish(message);
      replicaChannels.forEach((channel) => {
        channel.saveMessage(record);
      });
      return cloneValue(record);
    },
    getMessage(id) {
      const record = primaryChannel.getMessage(id);
      return record ? cloneValue(record) : undefined;
    },
    getMessages() {
      return primaryChannel.getMessages().map((record) => cloneValue(record));
    },
    saveMessage(entry) {
      primaryChannel.saveMessage(entry);
      replicaChannels.forEach((channel) => {
        channel.saveMessage(entry);
      });
    },
  };
}
