import { renderHook, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { useFocusRooms } from '../useFocusRooms';

// ── Mock the Worker API ─────────────────────────────────────────────────────
const mockList = vi.fn();
const mockJoin = vi.fn();
const mockLeave = vi.fn();
const mockHeartbeat = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    focusRooms: {
      list: (...args: unknown[]) => mockList(...args),
      join: (...args: unknown[]) => mockJoin(...args),
      leave: (...args: unknown[]) => mockLeave(...args),
      heartbeat: (...args: unknown[]) => mockHeartbeat(...args),
    },
  },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuthContext: () => ({ user: { id: 'user-123', email: 'test@test.com' } }),
}));

const SEED_ROOMS = [
  { id: 'room-1', name: 'Deep Work', emoji: '🧠', description: 'Focus hard.', active_users: 42, timer_end_at: null },
  { id: 'room-2', name: 'Study Hall', emoji: '📚', description: 'Study!', active_users: 15, timer_end_at: null },
];

describe('useFocusRooms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue({ rooms: SEED_ROOMS });
    mockJoin.mockResolvedValue({});
    mockLeave.mockResolvedValue({});
    mockHeartbeat.mockResolvedValue({});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── Data loading ────────────────────────────────────────────────────────
  describe('initial load', () => {
    it('starts in loading state', () => {
      const { result } = renderHook(() => useFocusRooms());
      expect(result.current.loading).toBe(true);
      expect(result.current.rooms).toHaveLength(0);
    });

    it('loads rooms from the API and sets loading=false', async () => {
      const { result } = renderHook(() => useFocusRooms());

      await act(async () => { await Promise.resolve(); });

      expect(mockList).toHaveBeenCalled();
      expect(result.current.loading).toBe(false);
      expect(result.current.rooms).toHaveLength(2);
      expect(result.current.rooms[0].name).toBe('Deep Work');
      expect(result.current.rooms[0].active_users).toBe(42);
    });

    it('shows fallback rooms when the API fetch fails', async () => {
      mockList.mockRejectedValueOnce(new Error('API offline'));

      const { result } = renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      expect(result.current.loading).toBe(false);
      // Fallback rooms should be populated
      expect(result.current.rooms.length).toBeGreaterThan(0);
      expect(result.current.error).not.toBeNull();
    });

    it('renders empty state when the API returns an empty list', async () => {
      mockList.mockResolvedValueOnce({ rooms: [] });

      const { result } = renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      expect(result.current.rooms).toHaveLength(0);
    });
  });

  // ── Polling ────────────────────────────────────────────────────────────
  describe('polling', () => {
    it('re-fetches rooms on the poll interval', async () => {
      vi.useFakeTimers();
      renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      expect(mockList).toHaveBeenCalledTimes(1);

      await act(async () => {
        vi.advanceTimersByTime(15_000);
        await Promise.resolve();
      });

      expect(mockList).toHaveBeenCalledTimes(2);

      await act(async () => {
        vi.advanceTimersByTime(15_000);
        await Promise.resolve();
      });

      expect(mockList).toHaveBeenCalledTimes(3);
    });
  });

  // ── Join / Leave ─────────────────────────────────────────────────────────
  describe('joinRoom', () => {
    it('calls join with the correct room id', async () => {
      const { result } = renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      await act(async () => {
        await result.current.joinRoom('room-1');
      });

      expect(mockJoin).toHaveBeenCalledWith('room-1');
      expect(result.current.activeRoomId).toBe('room-1');
    });

    it('sets activeRoomId to the joined room', async () => {
      const { result } = renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      await act(async () => {
        await result.current.joinRoom('room-2');
      });

      expect(result.current.activeRoomId).toBe('room-2');
    });

    it('leaves previous room before joining a new one', async () => {
      const { result } = renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      await act(async () => { await result.current.joinRoom('room-1'); });
      await act(async () => { await result.current.joinRoom('room-2'); });

      expect(mockLeave).toHaveBeenCalledWith('room-1');
      expect(mockJoin).toHaveBeenCalledWith('room-2');
    });

    it('optimistically updates active_users when join fails', async () => {
      mockJoin.mockRejectedValueOnce(new Error('network error'));

      const { result } = renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      const before = result.current.rooms.find((r) => r.id === 'room-1')!.active_users;

      await act(async () => {
        await result.current.joinRoom('room-1');
      });

      const after = result.current.rooms.find((r) => r.id === 'room-1')!.active_users;
      expect(after).toBe(before + 1);
    });
  });

  describe('leaveRoom', () => {
    it('calls leave and clears activeRoomId', async () => {
      const { result } = renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      await act(async () => { await result.current.joinRoom('room-1'); });
      await act(async () => { await result.current.leaveRoom('room-1'); });

      expect(mockLeave).toHaveBeenCalledWith('room-1');
      expect(result.current.activeRoomId).toBeNull();
    });

    it('never lets active_users go below 0 on optimistic update', async () => {
      mockList.mockResolvedValueOnce({
        rooms: [{ id: 'room-zero', name: 'Empty Room', emoji: '🪑', description: null, active_users: 0, timer_end_at: null }],
      });
      mockLeave.mockRejectedValueOnce(new Error('Leave failed'));

      const { result } = renderHook(() => useFocusRooms());
      await act(async () => { await Promise.resolve(); });

      await act(async () => { await result.current.leaveRoom('room-zero'); });

      const room = result.current.rooms.find((r) => r.id === 'room-zero');
      expect(room?.active_users).toBeGreaterThanOrEqual(0);
    });
  });
});
