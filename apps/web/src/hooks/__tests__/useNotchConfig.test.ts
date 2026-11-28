import { renderHook, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

// Real-behavior style, same as useFocusRooms.test.ts: mock the actual dependency
// (desktopCall) and assert the hook's real return, not a mock of useNotchConfig itself.
const desktopCallMock = vi.fn();
vi.mock('@/lib/desktopApi', () => ({
  desktopCall: (...args: unknown[]) => desktopCallMock(...args),
}));

import { useNotchConfig } from '../useNotchConfig';

const DEFAULT_WIDGETS = ['focus', 'now_playing', 'upcoming_tasks'];

describe('useNotchConfig', () => {
  beforeEach(() => {
    desktopCallMock.mockReset();
  });

  it('starts with widgets: [] before the fetch resolves (ambient state, nothing fetched yet)', () => {
    desktopCallMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useNotchConfig());
    expect(result.current.widgets).toEqual([]);
  });

  it('falls back to the default widget list when desktopCall rejects', async () => {
    desktopCallMock.mockRejectedValue(new Error('backend unreachable'));
    const { result } = renderHook(() => useNotchConfig());

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.widgets).toEqual(DEFAULT_WIDGETS);
  });

  it('falls back to the default widget list when the response has no widgets', async () => {
    desktopCallMock.mockResolvedValue({});
    const { result } = renderHook(() => useNotchConfig());

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.widgets).toEqual(DEFAULT_WIDGETS);
  });

  it('uses the resolved widgets when the backend returns a real list', async () => {
    desktopCallMock.mockResolvedValue({ widgets: ['focus'] });
    const { result } = renderHook(() => useNotchConfig());

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.widgets).toEqual(['focus']);
    expect(desktopCallMock).toHaveBeenCalledWith({ mode: 'local' }, { method: 'GET', path: '/settings/notch-widgets' });
  });
});
