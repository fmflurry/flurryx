import type { ResourceState } from "@flurryx/core";
import type { IStore, StoreDataShape } from "@flurryx/store";
import { formatActionName, type DevtoolsMessageLike } from "./formatters";

/** Subset of the browser Redux DevTools Extension connection API. */
export interface ReduxDevToolsConnection {
  init(state: unknown): void;
  send(action: { readonly type: string; readonly payload?: unknown }, state: unknown): void;
  subscribe(listener: (message: ReduxDevToolsIncomingMessage) => void): () => void;
  unsubscribe?(): void;
}

export interface ReduxDevToolsIncomingMessage {
  readonly type: string;
  readonly payload?: {
    readonly type?: string;
    readonly actionId?: number;
  };
  readonly state?: string;
}

export interface ReduxDevToolsExtension {
  connect(options?: { readonly name?: string }): ReduxDevToolsConnection;
}

export interface ConnectReduxDevToolsOptions {
  /** Display name shown in the Redux DevTools instance selector. @default 'FlurryxStore' */
  readonly name?: string;
  /** Optional explicit extension instance (defaults to `globalThis.__REDUX_DEVTOOLS_EXTENSION__`). */
  readonly extension?: ReduxDevToolsExtension;
  /** Optional Angular `DestroyRef` for automatic disconnection. */
  readonly destroyRef?: { onDestroy: (fn: () => void) => void };
}

export interface ReduxDevToolsHandle {
  /** Manually pushes the latest store history entry to Redux DevTools (also triggered automatically on updates). */
  sync(): void;
  /** Disconnects listeners and unsubscribes from Redux DevTools. */
  disconnect(): void;
}

function getGlobalReduxExtension(): ReduxDevToolsExtension | undefined {
  const g = globalThis as Record<string, unknown>;
  const ext = g["__REDUX_DEVTOOLS_EXTENSION__"];
  if (
    typeof ext === "object" &&
    ext !== null &&
    "connect" in ext &&
    typeof (ext as { connect?: unknown }).connect === "function"
  ) {
    return ext as ReduxDevToolsExtension;
  }
  return undefined;
}

/**
 * Connects a flurryx store to the browser Redux DevTools Extension.
 *
 * - Streams every store mutation as a structured action (`[StoreName] update: TASKS`).
 * - Supports time-travel (`JUMP_TO_ACTION`, `JUMP_TO_STATE`, `RESET`) directly back into
 *   Flurryx's built-in history via `store.restoreStoreAt(...)`.
 * - Safe no-op in SSR or browsers without the Redux DevTools Extension installed.
 */
export function connectReduxDevTools<TData extends StoreDataShape<TData>>(
  store: IStore<TData>,
  options: ConnectReduxDevToolsOptions = {}
): ReduxDevToolsHandle {
  const extension = options.extension ?? getGlobalReduxExtension();
  if (!extension) {
    return {
      sync: () => {},
      disconnect: () => {},
    };
  }

  const name = options.name ?? "FlurryxStore";
  const connection = extension.connect({ name });
  const initialHistory = store.history();
  const initialSnapshot = initialHistory[store.currentIndex()]?.snapshot ?? {};

  connection.init(initialSnapshot);

  let lastSentHistoryLength = initialHistory.length;
  let isApplyingDevToolsJump = false;
  const actionIdToHistoryIndex = new Map<number, number>([[0, 0]]);
  let nextActionId = 1;

  const sync = (): void => {
    if (isApplyingDevToolsJump) {
      return;
    }
    const history = store.history();
    if (history.length <= lastSentHistoryLength) {
      lastSentHistoryLength = history.length;
      return;
    }

    for (let i = lastSentHistoryLength; i < history.length; i++) {
      const entry = history[i]!;
      const msg = entry.message as DevtoolsMessageLike | null;
      const actionId = nextActionId++;
      actionIdToHistoryIndex.set(actionId, entry.index);
      connection.send(
        {
          type: formatActionName(name, msg),
          payload: msg ?? undefined,
        },
        entry.snapshot
      );
    }

    lastSentHistoryLength = history.length;
  };

  // Intercept store mutation methods so both BaseStore and LazyStore (whose keys
  // are created lazily) stream every committed history entry immediately after
  // snapshot capture, and restore original methods cleanly on disconnect().
  const wrappedMethods = [
    "update",
    "clear",
    "clearAll",
    "startLoading",
    "stopLoading",
    "startRefreshing",
    "updateKeyedOne",
    "clearKeyedOne",
    "startKeyedLoading",
    "startKeyedRefreshing",
    "replay",
    "replayDeadLetter",
    "replayDeadLetters",
  ] as const;

  const storeRecord = store as unknown as Record<
    string,
    (...args: unknown[]) => unknown
  >;
  const originals = new Map<string, (...args: unknown[]) => unknown>();

  for (const methodName of wrappedMethods) {
    const original = storeRecord[methodName];
    if (typeof original === "function") {
      originals.set(methodName, original);
      storeRecord[methodName] = (...args: unknown[]) => {
        const result = original.apply(store, args);
        sync();
        return result;
      };
    }
  }

  const unsubscribeDevTools = connection.subscribe((message) => {
    if (message.type !== "DISPATCH") {
      return;
    }

    const payloadType = message.payload?.type;
    if (payloadType === "RESET") {
      isApplyingDevToolsJump = true;
      try {
        store.restoreStoreAt(0);
        connection.init(store.history()[0]?.snapshot ?? {});
        lastSentHistoryLength = 1;
        actionIdToHistoryIndex.clear();
        actionIdToHistoryIndex.set(0, 0);
        nextActionId = 1;
      } finally {
        isApplyingDevToolsJump = false;
      }
      return;
    }

    if (
      (payloadType === "JUMP_TO_ACTION" || payloadType === "JUMP_TO_STATE") &&
      typeof message.payload?.actionId === "number"
    ) {
      const historyIdx = actionIdToHistoryIndex.get(message.payload.actionId);
      if (historyIdx !== undefined && historyIdx < store.history().length) {
        isApplyingDevToolsJump = true;
        try {
          store.restoreStoreAt(historyIdx);
        } finally {
          isApplyingDevToolsJump = false;
        }
      }
    }
  });

  const disconnect = (): void => {
    for (const [methodName, original] of originals.entries()) {
      storeRecord[methodName] = original;
    }
    originals.clear();
    unsubscribeDevTools();
    connection.unsubscribe?.();
  };

  if (options.destroyRef) {
    options.destroyRef.onDestroy(disconnect);
  }

  return {
    sync,
    disconnect,
  };
}

export type { ResourceState };
