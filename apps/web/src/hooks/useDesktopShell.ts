import { useMemo } from 'react';

/** Shape of Nova's Electron preload bridge actually used from this app so far. Narrower than
 * the full preload surface — extend as more of it gets consumed (e.g. notch voice capture). */
export interface DesktopBridge {
  onNowPlaying?: (callback: (track: { title: string; artist: string; thumbnail?: string; playbackStatus: string }) => void) => () => void;
}

// Extend window type for Electron bridge. This is the ONE global augmentation for
// `window.bridge` — widen this interface in place rather than adding another
// `declare global` elsewhere, which TypeScript would reject as a conflicting redeclaration.
declare global {
  interface Window {
    bridge?: DesktopBridge;
  }
}

export function useDesktopShell(): boolean {
  return useMemo(() => {
    if (typeof window === 'undefined') return false;
    return typeof window.bridge !== 'undefined';
  }, []);
}
