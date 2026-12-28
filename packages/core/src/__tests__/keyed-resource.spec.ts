import { describe, it, expect } from 'vitest';
import {
  isKeyedResourceData,
  createKeyedResourceData,
  isAnyKeyLoading,
  isAnyKeyRefreshing,
} from '../keyed-resource';

describe('isKeyedResourceData', () => {
  it('should return true for valid keyed resource data', () => {
    const data = createKeyedResourceData();
    expect(isKeyedResourceData(data)).toBe(true);
  });

  it('should return false for null', () => {
    expect(isKeyedResourceData(null)).toBe(false);
  });

  it('should return false for undefined', () => {
    expect(isKeyedResourceData(undefined)).toBe(false);
  });

  it('should return false for a primitive', () => {
    expect(isKeyedResourceData('string')).toBe(false);
    expect(isKeyedResourceData(42)).toBe(false);
  });

  it('should return false for arrays or objects with non-ResourceState values', () => {
    expect(isKeyedResourceData([])).toBe(false);
    expect(isKeyedResourceData({ a: 'not-a-state' })).toBe(false);
    expect(isKeyedResourceData({ a: {} })).toBe(false);
    expect(isKeyedResourceData({ a: { foo: 1 } })).toBe(false);
    expect(isKeyedResourceData({ a: null })).toBe(false);
  });

  it('should return true for a fully populated keyed resource (including isRefreshing)', () => {
    const data = {
      '1': {
        data: 'hello',
        isLoading: false,
        isRefreshing: true,
        status: 'Success' as const,
        errors: undefined,
      },
    };
    expect(isKeyedResourceData(data)).toBe(true);
  });
});

describe('createKeyedResourceData', () => {
  it('should create an empty keyed resource data structure', () => {
    const data = createKeyedResourceData<string, number>();
    expect(data).toEqual({});
  });

  it('should create independent instances', () => {
    const a = createKeyedResourceData();
    const b = createKeyedResourceData();
    expect(a).not.toBe(b);
  });
});

describe('isAnyKeyLoading', () => {
  it('should return false for empty keyed resource data', () => {
    expect(isAnyKeyLoading({})).toBe(false);
  });

  it('should return false when all keys have isLoading false', () => {
    expect(
      isAnyKeyLoading({
        a: { data: 1, isLoading: false, status: 'Success', errors: undefined },
        b: { data: 2, isLoading: false, status: 'Success', errors: undefined },
      })
    ).toBe(false);
  });

  it('should return true when at least one key is loading', () => {
    expect(
      isAnyKeyLoading({
        a: { data: 1, isLoading: false, status: 'Success', errors: undefined },
        b: { data: undefined, isLoading: true, status: undefined, errors: undefined },
      })
    ).toBe(true);
  });

  it('should return true when all keys are loading', () => {
    expect(
      isAnyKeyLoading({
        a: { data: undefined, isLoading: true, status: undefined, errors: undefined },
        b: { data: undefined, isLoading: true, status: undefined, errors: undefined },
      })
    ).toBe(true);
  });
});

describe('isAnyKeyRefreshing', () => {
  it('should return false for undefined or empty map', () => {
    expect(isAnyKeyRefreshing(undefined)).toBe(false);
    expect(isAnyKeyRefreshing({})).toBe(false);
  });

  it('should return false when all keys have isRefreshing false or undefined', () => {
    expect(
      isAnyKeyRefreshing({
        a: { data: 1, isLoading: false, isRefreshing: false, status: 'Success', errors: undefined },
        b: { data: 2, isLoading: false, status: 'Success', errors: undefined },
      })
    ).toBe(false);
  });

  it('should return true when at least one key is refreshing', () => {
    expect(
      isAnyKeyRefreshing({
        a: { data: 1, isLoading: false, isRefreshing: false, status: 'Success', errors: undefined },
        b: { data: 2, isLoading: false, isRefreshing: true, status: 'Success', errors: undefined },
      })
    ).toBe(true);
  });
});
