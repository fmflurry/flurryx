import { signal, type Signal, untracked, WritableSignal } from "@angular/core";
import { type ResourceState, type KeyedResourceKey } from "@flurryx/core";
import type {
  IStore,
  KeyedResourceEntryKey,
  KeyedResourceEntryValue,
  KeyedStoreKey,
  StoreCacheInvalidateEvent,
  StoreDataShape,
  StoreKey,
  StoreOptions,
  StoreResourceValue,
  StoreSignal,
  StoreUpdateOptions,
} from "./types";
import { createStoreSignalView } from "./store-signal";
import {
  selectKeyed,
  selectResource,
  type KeyedEntityView,
  type ResourceView,
} from "./selectors";
import { cloneValue } from "./store-clone";
import {
  createStoreHistory,
  type StoreHistoryDriver,
  type StoreHistoryEntry,
} from "./store-replay";
import type { StoreMessageRecord } from "./store-channels";
import { trackStore } from "./store-registry";
import {
  createDefaultState,
  createStoreMessageConsumer,
  createUpdateMessage,
  createClearMessage,
  createClearAllMessage,
  createStartLoadingMessage,
  createStopLoadingMessage,
  createStartRefreshingMessage,
  createUpdateKeyedOneMessage,
  createClearKeyedOneMessage,
  createStartKeyedLoadingMessage,
  createStartKeyedRefreshingMessage,
} from "./store-message-consumer";

type UpdateCallback = (
  nextState: ResourceState<unknown>,
  previousState: ResourceState<unknown>
) => void;

type CacheInvalidateCallback = (event: {
  key: string;
  resourceKey?: KeyedResourceKey;
}) => void;

/**
 * Lazy store that creates signals on first access.
 * Used by the `Store.for<Config>().build()` API where keys are
 * known only at the type level (no runtime enum).
 */
export class LazyStore<TData extends StoreDataShape<TData>>
  implements IStore<TData>
{
  private readonly signals = new Map<
    string,
    WritableSignal<ResourceState<unknown>>
  >();
  private readonly signalViews = new Map<string, Signal<unknown>>();
  private readonly hooks = new Map<string, UpdateCallback[]>();
  private readonly cacheInvalidateHooks = new Map<
    string,
    CacheInvalidateCallback[]
  >();
  private readonly historyDriver: StoreHistoryDriver<TData>;

  /** @inheritDoc */
  readonly restoreStoreAt = (index: number): void =>
    this.historyDriver.restoreStoreAt(index);

  /** @inheritDoc */
  readonly restoreResource = <K extends StoreKey<TData>>(
    key: K,
    index?: number
  ): void => this.historyDriver.restoreResource(key, index);

  /** @inheritDoc */
  readonly undo = (): boolean => this.historyDriver.undo();

  /** @inheritDoc */
  readonly redo = (): boolean => this.historyDriver.redo();

  /** @inheritDoc */
  getMessages(): readonly StoreMessageRecord<TData>[];

  /** @inheritDoc */
  getMessages<K extends StoreKey<TData>>(
    key: K
  ): readonly StoreMessageRecord<TData, K>[];

  getMessages<K extends StoreKey<TData>>(key?: K) {
    if (key === undefined) {
      return this.historyDriver.getMessages();
    }

    return this.historyDriver.getMessages(key);
  }

  readonly getDeadLetters = () => this.historyDriver.getDeadLetters();

  /** @inheritDoc */
  readonly replayDeadLetter = (id: number): boolean =>
    this.historyDriver.replayDeadLetter(id);

  /** @inheritDoc */
  readonly replayDeadLetters = (): number =>
    this.historyDriver.replayDeadLetters();

  /** @inheritDoc */
  readonly replayDeadLetterCommand = (
    id: number,
    resolver: Parameters<StoreHistoryDriver<TData>["replayDeadLetterCommand"]>[1]
  ): Promise<boolean> =>
    this.historyDriver.replayDeadLetterCommand(id, resolver);

  /** @inheritDoc */
  readonly getCurrentIndex = () => this.historyDriver.getCurrentIndex();

  /** @inheritDoc */
  readonly history: Signal<readonly StoreHistoryEntry<TData>[]>;

  /** @inheritDoc */
  readonly messages: Signal<readonly StoreMessageRecord<TData>[]>;

  /** @inheritDoc */
  readonly currentIndex: Signal<number>;

  /** @inheritDoc */
  readonly keys: Signal<readonly StoreKey<TData>[]>;

  private readonly keysSignal = signal<readonly StoreKey<TData>[]>([]);

  /** @inheritDoc */
  replay(id: number): number;

  /** @inheritDoc */
  replay(ids: readonly number[]): number;

  replay(idOrIds: number | readonly number[]): number {
    if (Array.isArray(idOrIds)) {
      return this.historyDriver.replay(idOrIds as readonly number[]);
    }

    return this.historyDriver.replay(idOrIds as number);
  }

  /** @inheritDoc */
  getHistory(): readonly StoreHistoryEntry<TData>[];

  /** @inheritDoc */
  getHistory<K extends StoreKey<TData>>(
    key: K
  ): readonly StoreHistoryEntry<TData, K>[];

  getHistory<K extends StoreKey<TData>>(key?: K) {
    if (key === undefined) {
      return this.historyDriver.getHistory();
    }

    return this.historyDriver.getHistory(key);
  }

  constructor(options?: StoreOptions<TData>) {
    const consumer = createStoreMessageConsumer<TData>(
      {
        getOrCreate: <K extends StoreKey<TData>>(key: K) =>
          this.getOrCreate(key),
        getAllKeys: () => this.signals.keys() as Iterable<StoreKey<TData>>,
      },
      {
        notify: <K extends StoreKey<TData>>(
          key: K,
          next: TData[K],
          prev: TData[K]
        ) => this.notifyHooks(key, next, prev),
      }
    );

    this.historyDriver = createStoreHistory<TData>({
      captureSnapshot: () => consumer.createSnapshot(),
      applySnapshot: (snapshot) => consumer.applySnapshot(snapshot),
      applyKeyUpdate: (key, snapshotState) =>
        consumer.applyKeyUpdate(key, snapshotState),
      getAllKeys: () => this.signals.keys() as Iterable<StoreKey<TData>>,
      applyMessage: (message) => consumer.applyMessage(message),
      channel: options?.channel,
      maxHistory: options?.maxHistory,
      historyLimit: options?.historyLimit,
      hydrate: options?.hydrate,
    });

    this.history = this.historyDriver.historySignal;
    this.messages = this.historyDriver.messagesSignal;
    this.currentIndex = this.historyDriver.currentIndexSignal;
    this.keys = this.keysSignal.asReadonly();

    trackStore(this, {
      registry: options?.registry,
      isolateRegistry: options?.isolateRegistry,
    });
  }

  private getOrCreate<K extends StoreKey<TData>>(
    key: K
  ): WritableSignal<TData[K]> {
    let sig = this.signals.get(key);
    if (!sig) {
      sig = signal<ResourceState<unknown>>(createDefaultState());
      this.signals.set(key, sig);
      // The lazy key-registry bookkeeping is a side-effect of materialising
      // the slot, not of the caller's read. If `get()` is invoked inside a
      // `computed`/`effect`, letting the write escape that reactive context
      // triggers Angular's NG0600 guard. Wrap it in `untracked` so the
      // caller's reactive context stays clean.
      untracked(() => this.keysSignal.update((prev) => [...prev, key]));
    }
    return sig as WritableSignal<TData[K]>;
  }

  /** @inheritDoc */
  get<K extends StoreKey<TData>>(key: K): StoreSignal<TData, K> {
    const keyString = key.toString();
    const cachedView = this.signalViews.get(keyString);
    if (cachedView) {
      return cachedView as StoreSignal<TData, K>;
    }

    const signalView = createStoreSignalView<TData, K>(this.getOrCreate(key));
    this.signalViews.set(keyString, signalView as Signal<unknown>);
    return signalView;
  }

  /** @inheritDoc */
  select<K extends StoreKey<TData>>(
    key: K
  ): ResourceView<StoreResourceValue<TData, K>> {
    return selectResource(this, key);
  }

  /** @inheritDoc */
  selectKeyed<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey:
      | KeyedResourceEntryKey<TData, K>
      | (() => KeyedResourceEntryKey<TData, K> | undefined)
  ): KeyedEntityView<KeyedResourceEntryValue<TData, K>> {
    return selectKeyed(this, key, resourceKey);
  }

  /** @inheritDoc */
  update<K extends StoreKey<TData>>(
    key: K,
    newState: Partial<TData[K]>,
    options?: StoreUpdateOptions
  ): void {
    this.historyDriver.publish(
      createUpdateMessage<TData, K>(key, cloneValue(newState), options)
    );
  }

  /** @inheritDoc */
  clear<K extends StoreKey<TData>>(key: K): void {
    this.historyDriver.publish(createClearMessage<TData, K>(key));
  }

  /** @inheritDoc */
  clearAll(): void {
    this.historyDriver.publish(createClearAllMessage<TData>());
  }

  /** @inheritDoc */
  startLoading<K extends StoreKey<TData>>(key: K): void {
    this.historyDriver.publish(createStartLoadingMessage<TData, K>(key));
  }

  /** @inheritDoc */
  stopLoading<K extends StoreKey<TData>>(key: K): void {
    this.historyDriver.publish(createStopLoadingMessage<TData, K>(key));
  }

  /** @inheritDoc */
  startRefreshing<K extends StoreKey<TData>>(key: K): void {
    this.historyDriver.publish(createStartRefreshingMessage<TData, K>(key));
  }

  /** @inheritDoc */
  updateKeyedOne<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceEntryKey<TData, K>,
    entity: KeyedResourceEntryValue<TData, K>
  ): void {
    this.historyDriver.publish(
      createUpdateKeyedOneMessage<TData, K>(
        key,
        resourceKey,
        cloneValue(entity)
      )
    );
  }

  /** @inheritDoc */
  clearKeyedOne<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceEntryKey<TData, K>
  ): void {
    this.historyDriver.publish(
      createClearKeyedOneMessage<TData, K>(key, resourceKey)
    );
  }

  /** @inheritDoc */
  startKeyedLoading<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceEntryKey<TData, K>
  ): void {
    this.historyDriver.publish(
      createStartKeyedLoadingMessage<TData, K>(key, resourceKey)
    );
  }

  /** @inheritDoc */
  startKeyedRefreshing<K extends KeyedStoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceEntryKey<TData, K>
  ): void {
    this.historyDriver.publish(
      createStartKeyedRefreshingMessage<TData, K>(key, resourceKey)
    );
  }

  /** @inheritDoc */
  invalidateCacheFor<K extends StoreKey<TData>>(key: K): void;

  /** @inheritDoc */
  invalidateCacheFor<K extends StoreKey<TData>>(
    key: K,
    resourceKey: KeyedResourceKey
  ): void;

  invalidateCacheFor<K extends StoreKey<TData>>(
    key: K,
    resourceKey?: KeyedResourceKey
  ): void {
    this.notifyCacheInvalidateHooks(key, resourceKey);
  }

  /** @inheritDoc */
  onUpdate<K extends StoreKey<TData>>(
    key: K,
    callback: (state: TData[K], previousState: TData[K]) => void
  ): () => void {
    if (!this.hooks.has(key)) {
      this.hooks.set(key, []);
    }
    const typedCallback = callback as UpdateCallback;
    this.hooks.get(key)!.push(typedCallback);

    return () => {
      const keyHooks = this.hooks.get(key);
      if (!keyHooks) {
        return;
      }
      const index = keyHooks.indexOf(typedCallback);
      if (index > -1) {
        keyHooks.splice(index, 1);
      }
    };
  }

  /** @inheritDoc */
  onCacheInvalidate<K extends StoreKey<TData>>(
    key: K,
    callback: (event: StoreCacheInvalidateEvent<TData, K>) => void
  ): () => void {
    if (!this.cacheInvalidateHooks.has(key)) {
      this.cacheInvalidateHooks.set(key, []);
    }
    const typedCallback = callback as CacheInvalidateCallback;
    this.cacheInvalidateHooks.get(key)!.push(typedCallback);

    return () => {
      const keyHooks = this.cacheInvalidateHooks.get(key);
      if (!keyHooks) {
        return;
      }
      const index = keyHooks.indexOf(typedCallback);
      if (index > -1) {
        keyHooks.splice(index, 1);
      }
    };
  }

  private notifyHooks<K extends StoreKey<TData>>(
    key: K,
    nextState: TData[K],
    previousState: TData[K]
  ): void {
    const keyHooks = this.hooks.get(key);
    if (!keyHooks) {
      return;
    }

    const errors: unknown[] = [];

    keyHooks.forEach((hook) => {
      try {
        hook(
          nextState as ResourceState<unknown>,
          previousState as ResourceState<unknown>
        );
      } catch (error: unknown) {
        errors.push(error);
      }
    });

    if (errors.length > 0) {
      queueMicrotask(() => {
        if (errors.length === 1) {
          throw errors[0];
        }
        throw new AggregateError(
          errors,
          `${errors.length} onUpdate hooks threw for key "${String(key)}"`
        );
      });
    }
  }

  private notifyCacheInvalidateHooks<K extends StoreKey<TData>>(
    key: K,
    resourceKey?: KeyedResourceKey
  ): void {
    const keyHooks = this.cacheInvalidateHooks.get(key);
    if (!keyHooks) {
      return;
    }

    const event = {
      key: String(key),
      resourceKey,
    };
    const errors: unknown[] = [];

    keyHooks.forEach((hook) => {
      try {
        hook(event);
      } catch (error: unknown) {
        errors.push(error);
      }
    });

    if (errors.length > 0) {
      queueMicrotask(() => {
        if (errors.length === 1) {
          throw errors[0];
        }
        throw new AggregateError(
          errors,
          `${errors.length} onCacheInvalidate hooks threw for key "${String(key)}"`
        );
      });
    }
  }
}
