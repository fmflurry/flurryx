import type { ResourceErrors, ResourceState, ResourceStatus } from "@flurryx/core";
import type {
  IStore,
  StoreDataShape,
  StoreKey,
  StoreResourceValue,
} from "./types";

type RuntimeReadableStore = {
  get(key: never): () => ResourceState<unknown>;
  onUpdate(
    key: never,
    callback: (
      state: ResourceState<unknown>,
      previousState: ResourceState<unknown>
    ) => void
  ): () => void;
};

/**
 * Tuple entry binding a source store instance to one of its resource keys.
 */
export type DeriveSourceTuple = readonly [
  store: RuntimeReadableStore,
  key: string
];

/** Extracts the tuple of `data | undefined` values from an array of {@link DeriveSourceTuple}s. */
export type DeriveSourceDataTuple<
  TSources extends readonly DeriveSourceTuple[]
> = {
  [I in keyof TSources]: TSources[I] extends readonly [
    IStore<infer TData>,
    infer TKey
  ]
    ? TData extends StoreDataShape<TData>
      ? TKey extends StoreKey<TData>
        ? StoreResourceValue<TData, TKey> | undefined
        : never
      : never
    : never;
};

/** Extracts the tuple of `ResourceState` objects from an array of {@link DeriveSourceTuple}s. */
export type DeriveSourceStateTuple<
  TSources extends readonly DeriveSourceTuple[]
> = {
  [I in keyof TSources]: TSources[I] extends readonly [
    IStore<infer TData>,
    infer TKey
  ]
    ? TData extends StoreDataShape<TData>
      ? TKey extends StoreKey<TData>
        ? TData[TKey]
        : never
      : never
    : never;
};

/**
 * Options for {@link deriveFrom}.
 */
export interface DeriveFromOptions<
  TSources extends readonly DeriveSourceTuple[],
  TTargetValue
> {
  /**
   * Combines the latest `data` values (and full `ResourceState` objects) from all
   * source slots into the derived target `data` payload.
   */
  readonly mapData: (
    values: DeriveSourceDataTuple<TSources>,
    states: DeriveSourceStateTuple<TSources>
  ) => TTargetValue;
  /**
   * When `true`, immediately computes and writes the initial derived state upon wiring.
   * @default true
   */
  readonly syncInitial?: boolean;
  /**
   * Angular `DestroyRef` (or any object with an `onDestroy` method) for
   * automatic cleanup.
   */
  readonly destroyRef?: { onDestroy: (fn: () => void) => void };
}

function aggregateStates(states: readonly ResourceState<unknown>[]): {
  isLoading: boolean;
  isRefreshing: boolean | undefined;
  status: ResourceStatus | undefined;
  errors: ResourceErrors | undefined;
} {
  let isLoading = false;
  let hasRefreshing = false;
  let isRefreshing = false;
  let errorState: ResourceState<unknown> | undefined;
  let allSuccess = states.length > 0;

  for (let i = 0; i < states.length; i++) {
    const state = states[i]!;
    if (state.isLoading === true) {
      isLoading = true;
    }
    if (state.isRefreshing !== undefined) {
      hasRefreshing = true;
      if (state.isRefreshing === true) {
        isRefreshing = true;
      }
    }
    if (state.status === "Error" && !errorState) {
      errorState = state;
    }
    if (state.status !== "Success") {
      allSuccess = false;
    }
  }

  const status: ResourceStatus | undefined = errorState
    ? "Error"
    : allSuccess
      ? "Success"
      : undefined;

  return {
    isLoading,
    isRefreshing: hasRefreshing ? isRefreshing : undefined,
    status,
    errors: errorState?.errors,
  };
}

/**
 * Derives a single target slot reactively from **multiple** source store slots.
 *
 * Whenever any source slot changes, `mapData` is invoked with the latest tuple
 * of source `data` payloads and states. Loading, refreshing, status, and errors
 * are aggregated automatically across all sources.
 *
 * @returns Cleanup function that unsubscribes from every source slot.
 */
export function deriveFrom<
  const TSources extends readonly DeriveSourceTuple[],
  TTarget extends StoreDataShape<TTarget>,
  TTargetKey extends StoreKey<TTarget>
>(
  sources: TSources,
  target: IStore<TTarget>,
  targetKey: TTargetKey,
  options: DeriveFromOptions<TSources, StoreResourceValue<TTarget, TTargetKey>>
): () => void {
  const recompute = (): void => {
    const states = sources.map(([store, key]) =>
      (store.get as (k: string) => () => ResourceState<unknown>)(key)()
    ) as unknown as DeriveSourceStateTuple<TSources>;
    const values = states.map(
      (state) => (state as ResourceState<unknown>).data
    ) as unknown as DeriveSourceDataTuple<TSources>;

    const nextData = options.mapData(values, states);
    const meta = aggregateStates(
      states as unknown as readonly ResourceState<unknown>[]
    );

    const nextState: Partial<
      ResourceState<StoreResourceValue<TTarget, TTargetKey>>
    > = {
      data: nextData,
      isLoading: meta.isLoading,
      status: meta.status,
      errors: meta.errors,
    };
    if (meta.isRefreshing !== undefined) {
      nextState.isRefreshing = meta.isRefreshing;
    }

    target.update(targetKey, nextState as Partial<TTarget[TTargetKey]>);
  };

  const cleanups = sources.map(([store, key]) =>
    (
      store.onUpdate as (
        k: string,
        cb: (state: ResourceState<unknown>, prev: ResourceState<unknown>) => void
      ) => () => void
    )(key, () => {
      recompute();
    })
  );

  if (options.syncInitial !== false) {
    recompute();
  }

  const cleanup = () => {
    for (let i = 0; i < cleanups.length; i++) {
      cleanups[i]!();
    }
  };

  if (options.destroyRef) {
    options.destroyRef.onDestroy(cleanup);
  }

  return cleanup;
}
