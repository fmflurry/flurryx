import type { ResourceState } from "@flurryx/core";

const immutableValues = new WeakSet<object>();

function freezeDeep(value: unknown): void {
  if (
    value === null ||
    typeof value !== "object" ||
    immutableValues.has(value)
  ) {
    return;
  }

  immutableValues.add(value);
  Reflect.ownKeys(value).forEach((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor && "value" in descriptor) {
      freezeDeep(descriptor.value);
    }
  });
  Object.freeze(value);
}

/**
 * Deep-freezes `value` and marks it so every copy a store makes (updates,
 * message log entries, history snapshots) shares it by reference instead of
 * deep-cloning it. Only pass data that will never be mutated again.
 */
export function immutable<T>(value: T): T {
  freezeDeep(value);
  return value;
}

/**
 * Creates a deep clone of the given value.
 *
 * **Warning:** Class instances with constructor logic, private fields, or
 * non-enumerable state will not clone correctly. The clone preserves the
 * prototype chain via `Object.create(Object.getPrototypeOf(...))` but does
 * **not** invoke the constructor, so any side-effects or hidden state set
 * during construction will be missing from the clone.
 */
export function cloneValue<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    return cloneReference(value, new WeakMap<object, unknown>());
  }

  return value;
}

function cloneReference<T extends object>(
  value: T,
  seen: WeakMap<object, unknown>
): T {
  if (immutableValues.has(value)) {
    return value;
  }

  const seenClone = seen.get(value);
  if (seenClone) {
    return seenClone as T;
  }

  if (Array.isArray(value)) {
    const length = value.length;
    const clonedArray = new Array<unknown>(length);
    seen.set(value, clonedArray);
    for (let i = 0; i < length; i++) {
      if (i in value) {
        clonedArray[i] = cloneValueWithSeen(value[i], seen);
      }
    }
    return clonedArray as T;
  }

  const proto = Object.getPrototypeOf(value);

  // Fast path for plain objects (avoids Reflect.ownKeys / getOwnPropertyDescriptor / defineProperty overhead)
  if (proto === Object.prototype || proto === null) {
    const clonedObject: Record<PropertyKey, unknown> =
      proto === null ? Object.create(null) : {};
    seen.set(value, clonedObject);

    const record = value as Record<PropertyKey, unknown>;
    const keys = Object.keys(record);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      clonedObject[key] = cloneValueWithSeen(record[key], seen);
    }

    const symbols = Object.getOwnPropertySymbols(record);
    for (let i = 0; i < symbols.length; i++) {
      const sym = symbols[i]!;
      if (Object.prototype.propertyIsEnumerable.call(record, sym)) {
        clonedObject[sym] = cloneValueWithSeen(record[sym], seen);
      }
    }

    return clonedObject as T;
  }

  if (value instanceof Date) {
    return new Date(value.getTime()) as T;
  }

  if (value instanceof Map) {
    const clonedMap = new Map<unknown, unknown>();
    seen.set(value, clonedMap);
    for (const [key, entryValue] of value) {
      clonedMap.set(
        cloneValueWithSeen(key, seen),
        cloneValueWithSeen(entryValue, seen)
      );
    }
    return clonedMap as T;
  }

  if (value instanceof Set) {
    const clonedSet = new Set<unknown>();
    seen.set(value, clonedSet);
    for (const entryValue of value) {
      clonedSet.add(cloneValueWithSeen(entryValue, seen));
    }
    return clonedSet as T;
  }

  const clonedObject = Object.create(proto) as Record<PropertyKey, unknown>;
  seen.set(value, clonedObject);

  const ownKeys = Reflect.ownKeys(value);
  for (let i = 0; i < ownKeys.length; i++) {
    const key = ownKeys[i]!;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) {
      continue;
    }

    if ("value" in descriptor) {
      descriptor.value = cloneValueWithSeen(descriptor.value, seen);
    }

    Object.defineProperty(clonedObject, key, descriptor);
  }

  return clonedObject as T;
}

function cloneValueWithSeen<T>(value: T, seen: WeakMap<object, unknown>): T {
  if (value !== null && typeof value === "object") {
    return cloneReference(value, seen);
  }

  return value;
}

/**
 * Creates a minimal patch object that, when spread onto `currentState`, produces `snapshotState`.
 * Properties present in the snapshot are cloned; properties absent from the snapshot are set to `undefined`.
 *
 * @param currentState - The current slot state.
 * @param snapshotState - The target snapshot state to restore.
 * @returns A partial state object suitable for `Signal.update()`.
 */
export function createSnapshotRestorePatch<
  TState extends ResourceState<unknown>
>(currentState: TState, snapshotState: TState): Partial<TState> {
  const patch: Record<PropertyKey, unknown> = {};
  const snapshotRecord = snapshotState as Record<PropertyKey, unknown>;
  const currentKeys = Reflect.ownKeys(currentState);
  const snapshotKeys = Reflect.ownKeys(snapshotState);

  for (let i = 0; i < snapshotKeys.length; i++) {
    const key = snapshotKeys[i]!;
    patch[key] = cloneValue(snapshotRecord[key]);
  }

  for (let i = 0; i < currentKeys.length; i++) {
    const key = currentKeys[i]!;
    if (!Object.prototype.hasOwnProperty.call(snapshotState, key)) {
      patch[key] = undefined;
    }
  }

  return patch as Partial<TState>;
}
