import { useCallback, useEffect, useState } from 'react';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';

// The notch page only ever runs as Nova's Electron pill, same machine as its backend
// (port 8765) — unlike DesktopControlPage there is no remote/cloud mode to choose between.
const ctx: DesktopContext = { mode: 'local' };

const DEFAULT_WIDGETS = ['focus', 'now_playing', 'upcoming_tasks'];

interface NotchWidgetsResponse {
  widgets: string[];
}

/** Reads/writes which widgets the notch's hover-expand view shows, via
 * `GET/PUT /settings/notch-widgets`. Starts empty (nothing fetched yet) so the ambient pill
 * never has data to show; resolves to the backend's list, or the same default it uses, if the
 * fetch fails (e.g. backend not reachable, or this page loaded outside Electron). */
export function useNotchConfig(): { widgets: string[]; setWidgets: (widgets: string[]) => Promise<void> } {
  const [widgets, setWidgetsState] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    desktopCall<NotchWidgetsResponse>(ctx, { method: 'GET', path: '/settings/notch-widgets' })
      .then((res) => {
        if (!cancelled) setWidgetsState(res.widgets ?? DEFAULT_WIDGETS);
      })
      .catch(() => {
        if (!cancelled) setWidgetsState(DEFAULT_WIDGETS);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Intentionally not wired to any UI yet — there is no widget-customization screen in this
  // milestone; it's exposed here ready for a future task to build one against.
  const setWidgets = useCallback(async (next: string[]) => {
    const res = await desktopCall<NotchWidgetsResponse>(ctx, {
      method: 'PUT',
      path: '/settings/notch-widgets',
      body: { widgets: next },
    });
    setWidgetsState(res.widgets ?? next);
  }, []);

  return { widgets, setWidgets };
}
