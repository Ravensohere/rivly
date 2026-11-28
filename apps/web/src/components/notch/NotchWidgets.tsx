import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { usePolled } from '@/components/desktop/RemoteConsole';
import { useDesktopShell } from '@/hooks/useDesktopShell';
import { Timer, ListTodo, Music } from 'lucide-react';

const ctx: DesktopContext = { mode: 'local' };

interface FocusSession {
  intention: string;
  duration_seconds: number;
  status: string;
}

interface NotchTask {
  id: number;
  title: string;
  done: boolean;
  due_at: string | null;
}

interface NowPlayingTrack {
  // Optional, matching the real preload contract (companion app's preload.ts NowPlayingSession)
  // — there is no backend fallback to paper over a missing title/artist here.
  title?: string;
  artist?: string;
  thumbnail?: string;
  // Real values: "closed" | "opened" | "changing" | "stopped" | "playing" | "paused" — "closed"
  // and "stopped" both mean nothing worth showing, same as no session at all.
  playbackStatus: string;
}

interface WidgetProps {
  /** Each widget reports whether it currently has anything to show, so the container can
   * show one whole-panel fallback instead of a blank panel when every widget is empty — without
   * any widget itself growing a placeholder of its own. */
  onRenderChange: (hasContent: boolean) => void;
}

const WIDGET_COMPONENTS: Record<string, ComponentType<WidgetProps>> = {
  focus: FocusWidget,
  now_playing: NowPlayingWidget,
  upcoming_tasks: UpcomingTasksWidget,
};

/** The notch's hover-expanded widget list. Each entry in `widgets` maps to its own small
 * component, which fetches its own data and independently decides whether it has anything
 * worth showing — an unknown widget id, or one with nothing to show yet, simply renders
 * nothing rather than a placeholder. If every configured widget ends up empty, the panel
 * itself shows one "nothing to show" line rather than being visibly blank. */
export function NotchWidgets({ widgets }: { widgets: string[] }) {
  const [rendered, setRendered] = useState<Record<string, boolean>>({});

  const reportRendered = useCallback((id: string, hasContent: boolean) => {
    setRendered((prev) => (prev[id] === hasContent ? prev : { ...prev, [id]: hasContent }));
  }, []);

  const anyContent = widgets.some((id) => rendered[id]);

  return (
    <div className="flex flex-col gap-2 min-w-[200px]">
      {widgets.map((id) => {
        const Widget = WIDGET_COMPONENTS[id];
        return Widget ? <Widget key={id} onRenderChange={(hasContent) => reportRendered(id, hasContent)} /> : null;
      })}
      {!anyContent && <p className="text-xs text-muted-foreground">Nothing to show right now.</p>}
    </div>
  );
}

function FocusWidget({ onRenderChange }: WidgetProps) {
  const active = usePolled(
    () => desktopCall<FocusSession | null>(ctx, { method: 'GET', path: '/focus/active' }),
    10000,
    true,
  );
  const session = active.data;
  useEffect(() => onRenderChange(!!session), [session, onRenderChange]);
  if (!session) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <Timer className="w-3.5 h-3.5 text-primary shrink-0" />
      <span className="truncate">{session.intention}</span>
    </div>
  );
}

function UpcomingTasksWidget({ onRenderChange }: WidgetProps) {
  const tasks = usePolled(() => desktopCall<NotchTask[]>(ctx, { method: 'GET', path: '/tasks' }), 10000, true);
  const items = (tasks.data ?? [])
    .filter((t) => !t.done && t.due_at)
    .sort((a, b) => new Date(a.due_at as string).getTime() - new Date(b.due_at as string).getTime())
    .slice(0, 3);
  useEffect(() => onRenderChange(items.length > 0), [items.length, onRenderChange]);
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-xs">
      {items.map((t) => (
        <div key={t.id} className="flex items-center gap-2">
          <ListTodo className="w-3 h-3 text-muted-foreground shrink-0" />
          <span className="truncate">{t.title}</span>
        </div>
      ))}
    </div>
  );
}

/** Subscribes to Nova's Electron preload `onNowPlaying`, when present. There is no one-shot
 * fetch and no backend fallback — outside Electron (no `window.bridge.onNowPlaying`) this
 * renders nothing, rather than a placeholder claiming to show now-playing data it can't get. */
function NowPlayingWidget({ onRenderChange }: WidgetProps) {
  const isDesktop = useDesktopShell();
  const [track, setTrack] = useState<NowPlayingTrack | null>(null);

  useEffect(() => {
    const onNowPlaying = window.bridge?.onNowPlaying;
    if (!onNowPlaying) return;
    return onNowPlaying(setTrack);
  }, [isDesktop]);

  // "closed"/"stopped" mean nothing is playing — treat that as no content, same as no session,
  // rather than rendering a stale or blank-looking row. A session with no title is likewise
  // nothing worth showing (matches the "render nothing" convention the other widgets use,
  // rather than a placeholder like "Unknown track").
  const isPlaying = track?.playbackStatus !== 'closed' && track?.playbackStatus !== 'stopped';
  const hasContent = isDesktop && !!track && isPlaying && !!track.title;
  useEffect(() => onRenderChange(hasContent), [hasContent, onRenderChange]);
  if (!hasContent || !track) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <Music className="w-3.5 h-3.5 text-primary shrink-0" />
      <span className="truncate">{track.artist ? `${track.title} · ${track.artist}` : track.title}</span>
    </div>
  );
}
