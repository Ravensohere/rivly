import { renderHook } from '@testing-library/react';
import { useDesktopShell } from '../useDesktopShell';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

describe('useDesktopShell', () => {
  beforeEach(() => {
    // Ensure bridge is clean before each test
    delete (window as any).bridge;
  });

  afterEach(() => {
    // Clean up after each test
    delete (window as any).bridge;
  });

  it('returns false when window.bridge is undefined', () => {
    // @ts-expect-error test override
    delete (window as any).bridge;
    expect(renderHook(() => useDesktopShell()).result.current).toBe(false);
  });

  it('returns true when window.bridge is present', () => {
    (window as any).bridge = {};
    expect(renderHook(() => useDesktopShell()).result.current).toBe(true);
  });
});
