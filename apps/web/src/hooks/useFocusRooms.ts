import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '@/lib/api';
import { useAuthContext } from '@/contexts/AuthContext';

export interface FocusRoom {
  id: string;
  name: string;
  emoji: string;
  description: string | null;
  active_users: number;
  timer_end_at: string | null;
}

interface UseFocusRoomsReturn {
  rooms: FocusRoom[];
  loading: boolean;
  error: string | null;
  joinRoom: (roomId: string) => Promise<void>;
  leaveRoom: (roomId: string) => Promise<void>;
  activeRoomId: string | null;
}

// D1/Workers has no equivalent to Supabase's postgres_changes realtime
// subscription (which the old implementation used but which never actually
// worked - focus_rooms didn't exist on production). Short-poll instead.
//
// There is no beforeunload "leave the room" call: sendBeacon can't carry a
// custom Authorization header, so it can't authenticate against the
// worker's session check - a broken implementation would be worse than
// none. A member who closes the tab without calling leaveRoom() ages out of
// active_users via the worker's staleness window instead
// (worker/src/routes/focusRooms.ts's STALE_AFTER_MS), which is the honest
// bound on how stale the count can get, not a silent gap.
const POLL_INTERVAL_MS = 15_000;
const HEARTBEAT_INTERVAL_MS = 60_000;

export function useFocusRooms(): UseFocusRoomsReturn {
  const [rooms, setRooms] = useState<FocusRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const { user } = useAuthContext();

  const activeRoomRef = useRef<string | null>(null);

  const fetchRooms = useCallback(async () => {
    try {
      const { rooms: fetched } = await api.focusRooms.list();
      setRooms(fetched as FocusRoom[]);
      setError(null);
    } catch (err) {
      console.error('[FocusRooms] fetch error:', err);
      setError('Could not load focus rooms. Showing cached data.');
      setRooms((prev) =>
        prev.length > 0
          ? prev
          : [
              { id: 'deep-work', name: 'Deep Work', emoji: '🧠', description: 'Intense focus.', active_users: 0, timer_end_at: null },
              { id: 'study-hall', name: 'Study Hall', emoji: '📚', description: 'Reading and learning.', active_users: 0, timer_end_at: null },
              { id: 'morning-focus', name: 'Morning Focus', emoji: '🌅', description: 'Start your day strong.', active_users: 0, timer_end_at: null },
              { id: 'evening-wind-down', name: 'Evening Wind-Down', emoji: '🌙', description: 'Calm evening work.', active_users: 0, timer_end_at: null },
              { id: 'flow-state', name: 'Flow State', emoji: '🌊', description: 'Get in the zone.', active_users: 0, timer_end_at: null },
            ]
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Poll instead of a realtime subscription.
  useEffect(() => {
    fetchRooms();
    const interval = setInterval(fetchRooms, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [fetchRooms]);

  // Heartbeat while in a room, so the membership row doesn't go stale.
  useEffect(() => {
    if (!activeRoomId) return;
    const interval = setInterval(() => {
      api.focusRooms.heartbeat(activeRoomId).catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [activeRoomId]);

  const leaveRoomById = useCallback(async (roomId: string) => {
    try {
      await api.focusRooms.leave(roomId);
    } catch (err) {
      console.error('[FocusRooms] leave error:', err);
    }
    setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, active_users: Math.max(0, r.active_users - 1) } : r)));
  }, []);

  const joinRoom = useCallback(async (roomId: string) => {
    if (!user) return;
    if (activeRoomRef.current && activeRoomRef.current !== roomId) {
      await leaveRoomById(activeRoomRef.current);
    }

    try {
      await api.focusRooms.join(roomId);
    } catch (err) {
      console.error('[FocusRooms] join error:', err);
    }
    setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, active_users: r.active_users + 1 } : r)));
    setActiveRoomId(roomId);
    activeRoomRef.current = roomId;
  }, [user, leaveRoomById]);

  const leaveRoom = useCallback(async (roomId: string) => {
    await leaveRoomById(roomId);
    setActiveRoomId(null);
    activeRoomRef.current = null;
  }, [leaveRoomById]);

  return { rooms, loading, error, joinRoom, leaveRoom, activeRoomId };
}
