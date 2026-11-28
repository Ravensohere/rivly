import { useEffect, useState, type ComponentType } from 'react';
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
  title: string;
  artist: string;
  thumbnail?: string;
  playbackStatus: string;
}

const WIDGET_COMPONENTS: Record<string, ComponentType> = {
  focus: FocusWidget,
  now_playing: NowPlayingWidget,
  upcoming_tasks: UpcomingTasksWidget,
};

/** The notch's hover-expanded widget list. Each entry in `widgets` maps to its own small
 * component, which fetches its own data and independently decides whether it has anything
 * worth showing — an unknown widget id, or one with nothing to show yet, simply renders
 * nothing rather than a placeholder. */
export function NotchWidgets({ widgets }: { widgets: string[] }) {
  return (
    <div className="flex flex-col gap-2 min-w-[200px]">
      {widgets.map((id) => {
        const Widget = WIDGET_COMPONENTS[id];
        return Widget ? <Widget key={id} /> : null;
      })}
    </div>
  );
}

function FocusWidget() {
  const active = usePolled(
    () => desktopCall<FocusSession | null>(ctx, { method: 'GET', path: '/focus/active' }),
    10000,
    true,
  );
  const session = active.data;
  if (!session) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <Timer className="w-3.5 h-3.5 text-primary shrink-0" />
      <span className="truncate">{session.intention}</span>
    </div>
  );
}

function UpcomingTasksWidget() {
  const tasks = usePolled(() => desktopCall<NotchTask[]>(ctx, { method: 'GET', path: '/tasks' }), 10000, true);
  const items = (tasks.data ?? [])
    .filter((t) => !t.done && t.due_at)
    .sort((a, b) => new Date(a.due_at as string).getTime() - new Date(b.due_at as string).getTime())
    .slice(0, 3);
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
function NowPlayingWidget() {
  const isDesktop = useDesktopShell();
  const [track, setTrack] = useState<NowPlayingTrack | null>(null);

  useEffect(() => {
    const onNowPlaying = window.bridge?.onNowPlaying;
    if (!onNowPlaying) return;
    return onNowPlaying(setTrack);
  }, [isDesktop]);

  if (!isDesktop || !track) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <Music className="w-3.5 h-3.5 text-primary shrink-0" />
      <span className="truncate">
        {track.title} — {track.artist}
      </span>
    </div>
  );
}
