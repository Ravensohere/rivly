import { useEffect, useState } from 'react';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { SlidersHorizontal } from 'lucide-react';

// Always-local, same as ApprovedFoldersSection.tsx/DictionarySection.tsx: this settings screen
// only exists inside the Electron shell today, so there is no pairing/cloud mode to resolve.
const ctx: DesktopContext = { mode: 'local' };

interface WidgetSettings {
  widget_opacity: number;
  widget_x: number | null;
  widget_y: number | null;
}

/** Widget opacity + read-only saved position. Position itself is set by dragging the widget
 * (persisted by the pill window's own drag handler, see useDesktopShell's dragWindowBy) — this
 * control is for opacity, which has no natural drag gesture. Ported from Nova's
 * WidgetAppearanceEditor.tsx onto the desktopCall/SectionCard pattern Tasks 1/2 established
 * (backend: GET/PUT /settings, see Nova's api.ts:15-26). Opacity live-previews via
 * `window.bridge?.setWidgetOpacity?.(value)` — optional-chained on both the object and the
 * method, same as VoiceCaptureBar.tsx's `setFocusable?.()` convention, so this still works in a
 * plain browser tab or against an older preload build missing the method; `desktopCall` PUT
 * persists it for next launch regardless. */
export default function WidgetAppearanceSection() {
  const [opacity, setOpacity] = useState(1);
  const [position, setPosition] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    desktopCall<WidgetSettings>(ctx, { method: 'GET', path: '/settings' })
      .then((s) => {
        setOpacity(s.widget_opacity);
        setPosition({ x: s.widget_x, y: s.widget_y });
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const changeOpacity = async (value: number) => {
    setOpacity(value);
    window.bridge?.setWidgetOpacity?.(value); // live preview, immediate
    try {
      await desktopCall(ctx, { method: 'PUT', path: '/settings', body: { widget_opacity: value } });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <SectionCard title="Widget appearance" icon={<SlidersHorizontal className="w-4 h-4 text-primary" />}>
      <p className="text-xs text-muted-foreground">
        Drag the widget anywhere to reposition it — the position is remembered.
      </p>
      <label className="flex flex-col gap-1.5 text-xs">
        <span>Opacity: {Math.round(opacity * 100)}%</span>
        <input
          type="range"
          min={0.2}
          max={1}
          step={0.05}
          value={opacity}
          onChange={(e) => void changeOpacity(Number(e.target.value))}
          className="w-full"
        />
      </label>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {position.x !== null && position.y !== null && (
        <p className="text-xs text-muted-foreground">
          Saved position: {position.x}, {position.y}
        </p>
      )}
    </SectionCard>
  );
}

function SectionCard({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="w-full rounded-2xl border border-border bg-card/40 p-4 flex flex-col gap-3">
      <p className="font-bold flex items-center gap-2 text-sm">
        {icon}
        {title}
      </p>
      {children}
    </div>
  );
}
