import { useEffect, useState } from 'react';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { Eye } from 'lucide-react';
import type { EyeShape } from '@/components/notch/NotchAvatar';

// Always-local, same as WidgetAppearanceSection.tsx/ApprovedFoldersSection.tsx: this settings
// screen only exists inside the Electron shell today, so there is no pairing/cloud mode to
// resolve.
const ctx: DesktopContext = { mode: 'local' };

interface NotchAppearanceSettings {
  notch_eye_color: string;
  notch_eye_shape: EyeShape;
}

const COLOR_PRESETS: { name: string; value: string }[] = [
  { name: 'Default', value: '#f4f6ff' },
  { name: 'Ocean', value: '#4fd1ff' },
  { name: 'Ember', value: '#ff7a4f' },
  { name: 'Violet', value: '#b98bff' },
  { name: 'Mint', value: '#5ff0b0' },
];

const SHAPE_PRESETS: { name: string; value: EyeShape }[] = [
  { name: 'Pill', value: 'pill' },
  { name: 'Round', value: 'round' },
  { name: 'Almond', value: 'almond' },
];

/** Notch avatar eye color/shape, ported from Nova's NotchAppearanceEditor.tsx onto the
 * desktopCall/SectionCard pattern Tasks 1-3 established (backend: GET/PUT /settings). Same
 * live-preview-then-persist pattern as WidgetAppearanceSection: push through the bridge
 * immediately via `window.bridge?.setNotchAppearance?.(color, shape)` - optional-chained on
 * both the object and the method so this still works in a plain browser tab or against an
 * older preload build missing it - then persist in the background via `desktopCall` PUT. */
export default function NotchAppearanceSection() {
  const [eyeColor, setEyeColor] = useState('#f4f6ff');
  const [eyeShape, setEyeShape] = useState<EyeShape>('pill');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    desktopCall<NotchAppearanceSettings>(ctx, { method: 'GET', path: '/settings' })
      .then((s) => {
        setEyeColor(s.notch_eye_color);
        setEyeShape(s.notch_eye_shape);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const change = async (color: string, shape: EyeShape) => {
    setEyeColor(color);
    setEyeShape(shape);
    window.bridge?.setNotchAppearance?.(color, shape); // live preview, immediate
    try {
      await desktopCall(ctx, {
        method: 'PUT',
        path: '/settings',
        body: { notch_eye_color: color, notch_eye_shape: shape },
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <SectionCard title="Notch appearance" icon={<Eye className="w-4 h-4 text-primary" />}>
      <div className="flex gap-2">
        {COLOR_PRESETS.map((p) => (
          <button
            key={p.value}
            type="button"
            title={p.name}
            aria-label={p.name}
            onClick={() => void change(p.value, eyeShape)}
            style={{
              width: 28,
              height: 28,
              borderRadius: '50%',
              background: p.value,
              border: eyeColor === p.value ? '2px solid white' : '1px solid #333',
              cursor: 'pointer',
            }}
          />
        ))}
      </div>
      <div className="flex gap-2">
        {SHAPE_PRESETS.map((p) => (
          <button
            key={p.value}
            type="button"
            onClick={() => void change(eyeColor, p.value)}
            className="text-xs rounded-full px-3 py-1.5"
            style={{
              background: eyeShape === p.value ? '#4fd1ff' : '#1b1f28',
              color: eyeShape === p.value ? '#06060a' : '#e6e8ee',
            }}
          >
            {p.name}
          </button>
        ))}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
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
