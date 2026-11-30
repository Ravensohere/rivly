import { renderHook, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

// Same discipline as useNotchConfig.test.ts: mock the actual dependency (desktopCall) and
// assert the hook's real return, not a mock of useNotchAppearance itself.
const desktopCallMock = vi.fn();
vi.mock('@/lib/desktopApi', () => ({
  desktopCall: (...args: unknown[]) => desktopCallMock(...args),
}));

import { useNotchAppearance } from '../useNotchAppearance';

describe('useNotchAppearance', () => {
  beforeEach(() => {
    desktopCallMock.mockReset();
  });

  it('defaults to the pill shape and default color when unset', async () => {
    desktopCallMock.mockResolvedValue({});
    const { result } = renderHook(() => useNotchAppearance());
    await waitFor(() => expect(result.current.eyeShape).toBe('pill'));
    expect(result.current.eyeColor).toBe('#f4f6ff');
  });

  it('uses the resolved color/shape when the backend returns real values', async () => {
    desktopCallMock.mockResolvedValue({ notch_eye_color: '#4fd1ff', notch_eye_shape: 'round' });
    const { result } = renderHook(() => useNotchAppearance());
    await waitFor(() => expect(result.current.eyeShape).toBe('round'));
    expect(result.current.eyeColor).toBe('#4fd1ff');
  });

  it('keeps the defaults when desktopCall rejects (backend unreachable)', async () => {
    desktopCallMock.mockRejectedValue(new Error('backend unreachable'));
    const { result } = renderHook(() => useNotchAppearance());
    await waitFor(() => expect(desktopCallMock).toHaveBeenCalled());
    expect(result.current.eyeShape).toBe('pill');
    expect(result.current.eyeColor).toBe('#f4f6ff');
  });
});
