import { describe, it, expect, vi, beforeEach } from 'vitest';
import { of, Observable } from 'rxjs';

vi.mock('@angular/core', async () => {
  return import('../__mocks__/@angular/core');
});

import { BaseStore, collectKeyed, LazyStore } from '@flurryx/store';
import type { KeyedResourceData, ResourceState } from '@flurryx/core';
import { SkipIfCached } from '../decorators/skip-if-cached';

enum TestEnum {
  DATA = 'DATA',
}

interface TestData {
  [TestEnum.DATA]: ResourceState<string>;
}

class TestStore extends BaseStore<typeof TestEnum, TestData> {
  constructor() {
    super(TestEnum);
  }
}

describe('SkipIfCached', () => {
  let store: TestStore;

  beforeEach(() => {
    store = new TestStore();
  });

  it('should execute method on first call', () => {
    const methodFn = vi.fn();

    class TestFacade {
      store = store;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store)
      loadData() {
        methodFn();
      }
    }

    const facade = new TestFacade();
    facade.loadData();

    expect(methodFn).toHaveBeenCalledTimes(1);
  });

  it('should skip execution when store has Success status', () => {
    const methodFn = vi.fn();

    class TestFacade {
      store = store;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store)
      loadData() {
        methodFn();
      }
    }

    const facade = new TestFacade();

    // First call - executes
    facade.loadData();
    expect(methodFn).toHaveBeenCalledTimes(1);

    // Simulate successful store state
    store.update(TestEnum.DATA, {
      data: 'cached',
      status: 'Success',
    });

    // Second call - should be skipped (cache hit)
    facade.loadData();
    expect(methodFn).toHaveBeenCalledTimes(1);
  });

  it('should skip execution when store isLoading', () => {
    const methodFn = vi.fn();

    class TestFacade {
      store = store;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store)
      loadData() {
        methodFn();
      }
    }

    const facade = new TestFacade();

    // First call executes and records cache
    facade.loadData();
    expect(methodFn).toHaveBeenCalledTimes(1);

    // Simulate loading state
    store.startLoading(TestEnum.DATA);

    // Second call with loading — should be skipped
    facade.loadData();
    expect(methodFn).toHaveBeenCalledTimes(1);
  });

  it('should re-execute after Error status', () => {
    const methodFn = vi.fn();

    class TestFacade {
      store = store;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store)
      loadData() {
        methodFn();
      }
    }

    const facade = new TestFacade();

    // First call
    facade.loadData();
    expect(methodFn).toHaveBeenCalledTimes(1);

    // Simulate error
    store.update(TestEnum.DATA, { status: 'Error', errors: [{ code: 'E', message: 'err' }] });

    // Second call — error clears cache, should re-execute
    facade.loadData();
    expect(methodFn).toHaveBeenCalledTimes(2);
  });

  it('should return observable when returnObservable is true', () => {
    class TestFacade {
      store = store;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store, true)
      loadData(): Observable<string> {
        return of('data');
      }
    }

    const facade = new TestFacade();
    const result = facade.loadData();

    expect(result).toBeDefined();

    let emitted: string | undefined;
    (result as Observable<string>).subscribe((v) => {
      emitted = v as string;
    });
    expect(emitted).toBe('data');
  });

  it('should return cached observable on subsequent calls', () => {
    const methodFn = vi.fn().mockReturnValue(of('data'));

    class TestFacade {
      store = store;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store, true)
      loadData(): Observable<string> {
        return methodFn();
      }
    }

    const facade = new TestFacade();

    // Simulate success state after first call
    store.update(TestEnum.DATA, { data: 'data', status: 'Success' });

    const result1 = facade.loadData();
    let emitted1: string | undefined;
    (result1 as Observable<string>).subscribe((v) => {
      emitted1 = v as string;
    });

    // Should return of(storeData) without calling original
    expect(emitted1).toBe('data');
    // First call goes to the original since the cache entry didn't exist yet
    expect(methodFn).toHaveBeenCalledTimes(1);
  });

  it('should execute original when store context is unavailable', () => {
    const methodFn = vi.fn().mockReturnValue('result');

    class TestFacade {
      store: TestStore | undefined = undefined;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store)
      loadData() {
        return methodFn();
      }
    }

    const facade = new TestFacade();
    const result = facade.loadData();

    expect(methodFn).toHaveBeenCalledTimes(1);
    expect(result).toBe('result');
  });

  it('should re-execute when args change', () => {
    const methodFn = vi.fn();

    class TestFacade {
      store = store;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store)
      loadData(id: string) {
        methodFn(id);
      }
    }

    const facade = new TestFacade();

    facade.loadData('a');
    expect(methodFn).toHaveBeenCalledTimes(1);

    // Simulate success
    store.update(TestEnum.DATA, { data: 'cached-a', status: 'Success' });

    // Same args - cache hit
    facade.loadData('a');
    expect(methodFn).toHaveBeenCalledTimes(1);

    // Different args - should re-execute
    facade.loadData('b');
    expect(methodFn).toHaveBeenCalledTimes(2);
  });

  it('should expire the very first keyed item after timeoutMs even when slot started empty', () => {
    vi.useFakeTimers();
    try {
      enum KeyedEnum {
        ITEMS = 'ITEMS',
      }
      interface KeyedData {
        [KeyedEnum.ITEMS]: ResourceState<KeyedResourceData<string, { id: string }>>;
      }
      class KeyedStore extends BaseStore<typeof KeyedEnum, KeyedData> {
        constructor() {
          super(KeyedEnum);
        }
      }

      const keyedStore = new KeyedStore();
      const fetchFn = vi.fn();

      class KeyedFacade {
        store = keyedStore;

        @SkipIfCached(KeyedEnum.ITEMS, (i: KeyedFacade) => i.store, false, 1000)
        loadItem(id: string) {
          fetchFn(id);
          // Simulate async completion after initial call when state.data was undefined
          queueMicrotask(() => {
            keyedStore.updateKeyedOne(KeyedEnum.ITEMS, id, { id });
          });
        }
      }

      const facade = new KeyedFacade();

      // First call while state.data is undefined
      facade.loadItem('a');
      expect(fetchFn).toHaveBeenCalledTimes(1);

      // Flush async response
      keyedStore.updateKeyedOne(KeyedEnum.ITEMS, 'a', { id: 'a' });

      // Within TTL -> cache hit
      vi.advanceTimersByTime(500);
      facade.loadItem('a');
      expect(fetchFn).toHaveBeenCalledTimes(1);

      // Past TTL -> cache miss (must re-fetch!)
      vi.advanceTimersByTime(600);
      facade.loadItem('a');
      expect(fetchFn).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should handle object key order and circular arguments safely', () => {
    const methodFn = vi.fn();

    class TestFacade {
      store = store;

      @SkipIfCached(TestEnum.DATA, (i: TestFacade) => i.store)
      loadWithFilter(filter: Record<string, unknown>) {
        methodFn(filter);
      }
    }

    const facade = new TestFacade();
    facade.loadWithFilter({ a: 1, b: 2 });
    store.update(TestEnum.DATA, { data: 'ok', status: 'Success' });

    // Equivalent object with different key order -> cache hit
    facade.loadWithFilter({ b: 2, a: 1 });
    expect(methodFn).toHaveBeenCalledTimes(1);

    // Circular object should not throw
    const circular: Record<string, unknown> = { name: 'loop' };
    circular['self'] = circular;
    expect(() => facade.loadWithFilter(circular)).not.toThrow();
    expect(methodFn).toHaveBeenCalledTimes(2);

    // Rich JS argument types (Date, RegExp, Map, Set, BigInt, null, undefined, Symbol, Function)
    const richArg = {
      at: new Date('2026-01-01T00:00:00.000Z'),
      pattern: /abc/gi,
      map: new Map([['k', 1]]),
      set: new Set(['x']),
      big: 10n,
      nil: null,
      undef: undefined,
      sym: Symbol('tag'),
      fn: () => {},
      arr: [1, -0],
    };
    facade.loadWithFilter(richArg);
    expect(methodFn).toHaveBeenCalledTimes(3);

    // Same rich argument values -> cache hit
    store.update(TestEnum.DATA, { data: 'ok', status: 'Success' });
    facade.loadWithFilter({
      ...richArg,
      at: new Date('2026-01-01T00:00:00.000Z'),
      map: new Map([['k', 1]]),
      set: new Set(['x']),
    });
    expect(methodFn).toHaveBeenCalledTimes(3);
  });

  it('should skip keyed mirrored execution when source success seeded cache', () => {
    interface DetailEntity {
      id: string;
      value: string;
    }

    type SourceData = {
      DETAIL: ResourceState<DetailEntity>;
    };

    type TargetData = {
      DETAIL: ResourceState<KeyedResourceData<string, DetailEntity>>;
    };

    const source = new LazyStore<SourceData>();
    const target = new LazyStore<TargetData>();
    const methodFn = vi.fn();

    collectKeyed<SourceData, TargetData, DetailEntity>(source, 'DETAIL', target, {
      extractId: (data) => data?.id,
    });

    class TestFacade {
      store = target;

      @SkipIfCached('DETAIL', (i: TestFacade) => i.store)
      loadData(id: string) {
        methodFn(id);
      }
    }

    source.update('DETAIL', {
      data: { id: 'a', value: 'alpha' },
      status: 'Success',
      isLoading: false,
    });

    const facade = new TestFacade();
    facade.loadData('a');
    facade.loadData('b');

    expect(methodFn).toHaveBeenCalledTimes(1);
    expect(methodFn).toHaveBeenCalledWith('b');
  });

  it('should re-execute only invalidated mirrored keyed resource', () => {
    interface DetailEntity {
      id: string;
      value: string;
    }

    type SourceData = {
      DETAIL: ResourceState<DetailEntity>;
    };

    type TargetData = {
      DETAIL: ResourceState<KeyedResourceData<string, DetailEntity>>;
    };

    const source = new LazyStore<SourceData>();
    const target = new LazyStore<TargetData>();
    const methodFn = vi.fn();

    collectKeyed<SourceData, TargetData, DetailEntity>(source, 'DETAIL', target, {
      extractId: (data) => data?.id,
    });

    class TestFacade {
      store = target;

      @SkipIfCached('DETAIL', (i: TestFacade) => i.store)
      loadData(id: string) {
        methodFn(id);
      }
    }

    source.update('DETAIL', {
      data: { id: 'a', value: 'alpha' },
      status: 'Success',
      isLoading: false,
    });
    source.update('DETAIL', {
      data: { id: 'b', value: 'beta' },
      status: 'Success',
      isLoading: false,
    });

    const facade = new TestFacade();
    facade.loadData('a');
    facade.loadData('b');

    expect(methodFn).not.toHaveBeenCalled();

    source.invalidateCacheFor('DETAIL', 'a');

    facade.loadData('a');
    facade.loadData('b');

    expect(methodFn).toHaveBeenCalledTimes(1);
    expect(methodFn).toHaveBeenCalledWith('a');
  });
});
