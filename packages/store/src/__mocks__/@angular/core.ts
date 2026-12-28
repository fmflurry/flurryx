export type Signal<T> = {
  (): T;
};

export type WritableSignal<T> = Signal<T> & {
  set: (value: T) => void;
  update: (fn: (value: T) => T) => void;
  asReadonly: () => Signal<T>;
};

export function signal<T>(initialValue: T): WritableSignal<T> {
  let value = initialValue;

  const getter = (() => value) as WritableSignal<T>;

  getter.set = (newValue: T) => {
    value = newValue;
  };

  getter.update = (fn: (current: T) => T) => {
    value = fn(value);
  };

  getter.asReadonly = () => getter as Signal<T>;

  return getter;
}

export function computed<T>(fn: () => T): Signal<T> {
  return (() => fn()) as Signal<T>;
}

export function untracked<T>(fn: () => T): T {
  return fn();
}

export class DestroyRef {
  private readonly callbacks: Array<() => void> = [];

  onDestroy(fn: () => void): () => void {
    this.callbacks.push(fn);
    return () => {
      const idx = this.callbacks.indexOf(fn);
      if (idx > -1) {
        this.callbacks.splice(idx, 1);
      }
    };
  }

  destroy(): void {
    for (const cb of [...this.callbacks]) {
      cb();
    }
    this.callbacks.length = 0;
  }
}

export class InjectionToken<T> {
  constructor(
    public readonly description: string,
    public readonly options?: {
      providedIn?: string | null;
      factory: () => T;
    }
  ) {}
}

// ---------------------------------------------------------------------------
// Minimal DI container for testing
// ---------------------------------------------------------------------------

const _providers = new Map<unknown, unknown>();

export function inject<T>(
  token: InjectionToken<T> | (abstract new (...args: never[]) => T),
  options?: { optional?: boolean }
): T {
  if (_providers.has(token)) {
    return _providers.get(token) as T;
  }
  if (token instanceof InjectionToken && token.options?.factory) {
    const instance = token.options.factory();
    _providers.set(token, instance);
    return instance;
  }
  if (options?.optional) {
    return null as T;
  }
  const desc = token instanceof InjectionToken ? token.description : String(token);
  throw new Error(`NullInjectorError: No provider for ${desc}`);
}

export function _setProvider<T>(token: unknown, value: T): void {
  _providers.set(token, value);
}

export function _resetProviders(): void {
  _providers.clear();
}
