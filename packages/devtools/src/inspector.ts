import { computed, signal, type Signal } from "@angular/core";
import type { ResourceState } from "@flurryx/core";
import type {
  DeadLetterCommandResolverResult,
  StoreDeadLetterEntry,
  StoreHistoryEntry,
  StoreMessageRecord,
} from "@flurryx/store";
import {
  formatDeadLetterDisplay,
  formatMessageTarget,
  formatMessageTypeLabel,
  type DevtoolsDeadLetterDisplay,
  type DevtoolsMessageLike,
} from "./formatters";

/**
 * Minimal structural contract any flurryx store satisfies for devtools inspection.
 * Avoids invariance casts when combining heterogeneous stores in one panel.
 */
export interface InspectableStore {
  readonly history: Signal<readonly StoreHistoryEntry<Record<string, ResourceState<unknown>>>[]>;
  readonly messages: Signal<readonly StoreMessageRecord<Record<string, ResourceState<unknown>>>[]>;
  readonly currentIndex: Signal<number>;
  readonly keys: Signal<readonly string[]>;
  undo(): boolean;
  redo(): boolean;
  restoreStoreAt(index: number): void;
  restoreResource(key: never, index?: number): void;
  replay(id: number): number;
  replayDeadLetter(id: number): boolean;
  replayDeadLetters(): number;
  replayDeadLetterCommand(
    id: number,
    resolver: (
      entry: Readonly<StoreDeadLetterEntry<Record<string, ResourceState<unknown>>>>
    ) => Promise<DeadLetterCommandResolverResult>
  ): Promise<boolean>;
  getDeadLetters(): readonly StoreDeadLetterEntry<Record<string, ResourceState<unknown>>>[];
}

export interface DevtoolsStoreSource {
  readonly name: string;
  readonly store: InspectableStore;
}

export interface DevtoolsTimelineEntry {
  readonly id: number | null;
  readonly index: number;
  readonly label: string;
  readonly target: string;
  readonly type: string;
  readonly acknowledgedAt: number | null;
  readonly isCurrent: boolean;
}

export interface DevtoolsDeadLetterItem {
  readonly id: number;
  readonly attempts: number;
  readonly failedAt: number;
  readonly display: DevtoolsDeadLetterDisplay;
  readonly target: string;
  readonly command: { readonly type: string; readonly payload?: unknown } | null;
}

export type SlotDiffKind = "added" | "changed" | "removed" | "unchanged";

export interface DevtoolsSlotDiff {
  readonly key: string;
  readonly kind: SlotDiffKind;
  readonly before: ResourceState<unknown> | undefined;
  readonly after: ResourceState<unknown> | undefined;
}

export interface DevtoolsSessionExport {
  readonly version: 1;
  readonly exportedAt: number;
  readonly storeName: string;
  readonly currentIndex: number;
  readonly historyLength: number;
  readonly snapshot: Record<string, ResourceState<unknown>>;
  readonly messages: readonly StoreMessageRecord<Record<string, ResourceState<unknown>>>[];
}

export interface StoreDevtoolsController {
  readonly sources: readonly DevtoolsStoreSource[];
  readonly activeIndex: Signal<number>;
  readonly activeSource: Signal<DevtoolsStoreSource>;
  readonly timeline: Signal<readonly DevtoolsTimelineEntry[]>;
  readonly deadLetters: Signal<readonly DevtoolsDeadLetterItem[]>;
  readonly currentIndex: Signal<number>;
  readonly canUndo: Signal<boolean>;
  readonly canRedo: Signal<boolean>;
  readonly operationCount: Signal<number>;
  selectStore(index: number): void;
  undo(): boolean;
  redo(): boolean;
  restoreAt(index: number): void;
  restoreResource(key: string, index?: number): void;
  replay(messageId: number): number;
  replayDeadLetter(id: number): boolean;
  replayAllDeadLetters(): number;
  diffAt(index?: number): readonly DevtoolsSlotDiff[];
  exportSession(): string;
}

function shallowSlotEqual(
  a: ResourceState<unknown> | undefined,
  b: ResourceState<unknown> | undefined
): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  return (
    a.isLoading === b.isLoading &&
    a.isRefreshing === b.isRefreshing &&
    a.status === b.status &&
    Object.is(a.data, b.data) &&
    Object.is(a.errors, b.errors)
  );
}

/**
 * Computes a slot-by-slot diff between two store snapshots.
 */
export function diffSnapshots(
  before: Readonly<Record<string, ResourceState<unknown> | undefined>>,
  after: Readonly<Record<string, ResourceState<unknown> | undefined>>
): readonly DevtoolsSlotDiff[] {
  const keys = new Set<string>([...Object.keys(before), ...Object.keys(after)]);
  const diffs: DevtoolsSlotDiff[] = [];

  for (const key of keys) {
    const prev = before[key];
    const next = after[key];
    let kind: SlotDiffKind;

    if (prev === undefined && next !== undefined) {
      kind = "added";
    } else if (prev !== undefined && next === undefined) {
      kind = "removed";
    } else if (shallowSlotEqual(prev, next)) {
      kind = "unchanged";
    } else {
      kind = "changed";
    }

    diffs.push({ key, kind, before: prev, after: next });
  }

  return diffs;
}

/**
 * Parses and validates a JSON session exported by `devtools.exportSession()`.
 */
export function parseDevtoolsSession(json: string): DevtoolsSessionExport {
  const parsed = JSON.parse(json) as Partial<DevtoolsSessionExport>;
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    parsed.version !== 1 ||
    typeof parsed.storeName !== "string" ||
    !Array.isArray(parsed.messages)
  ) {
    throw new Error("Invalid flurryx devtools session export payload");
  }
  return parsed as DevtoolsSessionExport;
}

/**
 * Creates a reactive multi-store DevTools controller for building inspector UIs,
 * time-travel timelines, snapshot diffs, dead-letter recovery, and session exports.
 */
export function createStoreDevtools(
  sources: readonly DevtoolsStoreSource[]
): StoreDevtoolsController {
  if (sources.length === 0) {
    throw new Error("createStoreDevtools requires at least one store source");
  }

  const activeIndexSig = signal(0);

  const activeSource = computed(() => {
    const idx = activeIndexSig();
    return sources[idx] ?? sources[0]!;
  });

  const currentIndex = computed(() => activeSource().store.currentIndex());

  const timeline = computed<readonly DevtoolsTimelineEntry[]>(() => {
    const store = activeSource().store;
    const curIdx = store.currentIndex();
    return store.history().map((entry) => {
      const msg = entry.message as DevtoolsMessageLike | null;
      return {
        id: entry.id,
        index: entry.index,
        label: msg ? formatMessageTypeLabel(msg.type) : "Initial state",
        target: formatMessageTarget(msg),
        type: msg ? msg.type : "init",
        acknowledgedAt: entry.acknowledgedAt,
        isCurrent: entry.index === curIdx,
      };
    });
  });

  const deadLetters = computed<readonly DevtoolsDeadLetterItem[]>(() => {
    const store = activeSource().store;
    // Subscribe to reactive messages signal so deadLetters updates reactively
    store.messages();
    return store.getDeadLetters().map((entry) => ({
      id: entry.id,
      attempts: entry.attempts,
      failedAt: entry.failedAt,
      target: formatMessageTarget(entry.message as DevtoolsMessageLike),
      command: entry.command,
      display: formatDeadLetterDisplay({
        status: "dead-letter",
        error: entry.error,
        httpStatus: entry.httpStatus,
        httpMessage: entry.httpMessage,
      }),
    }));
  });

  const canUndo = computed(() => currentIndex() > 0);
  const canRedo = computed(
    () => currentIndex() < activeSource().store.history().length - 1
  );
  const operationCount = computed(() =>
    Math.max(0, activeSource().store.history().length - 1)
  );

  return {
    sources,
    activeIndex: activeIndexSig.asReadonly(),
    activeSource,
    timeline,
    deadLetters,
    currentIndex,
    canUndo,
    canRedo,
    operationCount,
    selectStore(index: number) {
      if (index >= 0 && index < sources.length) {
        activeIndexSig.set(index);
      }
    },
    undo() {
      return activeSource().store.undo();
    },
    redo() {
      return activeSource().store.redo();
    },
    restoreAt(index: number) {
      activeSource().store.restoreStoreAt(index);
    },
    restoreResource(key: string, index?: number) {
      (
        activeSource().store.restoreResource as (
          k: string,
          i?: number
        ) => void
      )(key, index);
    },
    replay(messageId: number) {
      return activeSource().store.replay(messageId);
    },
    replayDeadLetter(id: number) {
      return activeSource().store.replayDeadLetter(id);
    },
    replayAllDeadLetters() {
      return activeSource().store.replayDeadLetters();
    },
    diffAt(index?: number) {
      const history = activeSource().store.history();
      const targetIndex = index ?? activeSource().store.currentIndex();
      const currentEntry = history[targetIndex];
      if (!currentEntry) {
        return [];
      }
      const prevEntry = targetIndex > 0 ? history[targetIndex - 1] : undefined;
      return diffSnapshots(
        (prevEntry?.snapshot ?? {}) as Record<
          string,
          ResourceState<unknown> | undefined
        >,
        currentEntry.snapshot as Record<
          string,
          ResourceState<unknown> | undefined
        >
      );
    },
    exportSession() {
      const { name, store } = activeSource();
      const history = store.history();
      const curIdx = store.currentIndex();
      const currentSnapshot = (history[curIdx]?.snapshot ?? {}) as Record<
        string,
        ResourceState<unknown>
      >;
      const payload: DevtoolsSessionExport = {
        version: 1,
        exportedAt: Date.now(),
        storeName: name,
        currentIndex: curIdx,
        historyLength: history.length,
        snapshot: currentSnapshot,
        messages: store.messages(),
      };
      return JSON.stringify(payload, null, 2);
    },
  };
}
