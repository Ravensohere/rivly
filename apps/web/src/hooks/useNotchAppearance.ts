import { useEffect, useState } from 'react';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import type { EyeShape } from '@/components/notch/NotchAvatar';

// The notch page only ever runs as Nova's Electron pill, same machine as its backend (port
// 8765) — same discipline as useNotchConfig.
const ctx: DesktopContext = { mode: 'local' };

const DEFAULT_EYE_COLOR = '#f4f6ff';
const DEFAULT_EYE_SHAPE: EyeShape = 'pill';

interface NotchAppearanceResponse {
  notch_eye_color?: string;
  notch_eye_shape?: EyeShape;
}

/** Read-only notch avatar appearance (eye color/shape), via `GET /settings`. Consumed by
 * NotchPage to pass real values into NotchAvatar instead of relying on its own defaults.
 * Mirrors useNotchConfig's split between a read-only hook and a direct `desktopCall` PUT for
 * writing — NotchAppearanceSection writes directly via its own PUT call, not through this
 * hook's setter (there is none). Falls back to the same defaults NotchAvatar itself uses if
 * the fetch fails or the fields are unset. */
export function useNotchAppearance(): { eyeColor: string; eyeShape: EyeShape } {
  const [eyeColor, setEyeColor] = useState(DEFAULT_EYE_COLOR);
  const [eyeShape, setEyeShape] = useState<EyeShape>(DEFAULT_EYE_SHAPE);

  useEffect(() => {
    let cancelled = false;
    desktopCall<NotchAppearanceResponse>(ctx, { method: 'GET', path: '/settings' })
      .then((s) => {
        if (cancelled) return;
        setEyeColor(s.notch_eye_color ?? DEFAULT_EYE_COLOR);
        setEyeShape(s.notch_eye_shape ?? DEFAULT_EYE_SHAPE);
      })
      .catch(() => {
        // Keep defaults (backend not reachable, or this page loaded outside Electron).
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { eyeColor, eyeShape };
}
