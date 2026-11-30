import { useMemo } from 'react';

/** Shape of Nova's Electron preload bridge actually used from this app so far. Narrower than
 * the full preload surface — extend as more of it gets consumed (e.g. notch voice capture).
 * `title`/`artist` are optional and `playbackStatus` includes non-playing values to match the
 * real preload contract (companion app's preload.ts) — there is no backend fallback to paper
 * over a missing field here. */
export interface DesktopBridge {
  onNowPlaying?: (callback: (track: { title?: string; artist?: string; thumbnail?: string; playbackStatus: string }) => void) => () => void;
  /** Grows/shrinks the real (fixed-size, `resizable: false`) Electron pill window to match this
   * page's actual rendered content size — the renderer measures its own content; main.ts clamps
   * and repositions the window. */
  setWidgetSize?: (width: number, height: number) => void;
  /** Moves the pill window by a screen-space delta. Driven by the renderer's own mousedown/
   * mousemove/mouseup tracking, not CSS `-webkit-app-region: drag` — that broke click handling
   * on the pill in the companion app (see its main.ts). */
  dragWindowBy?: (dx: number, dy: number) => void;
  /** The pill window defaults to focusable: false so global-hotkey dictation never steals OS
   * focus. Call with `true` while the transcript textarea needs real keyboard focus, `false`
   * when done. */
  setFocusable?: (focusable: boolean) => void;
  /** Live-previews the pill window's opacity (0-1) immediately while the appearance slider is
   * being dragged; `desktopCall` PUT /settings persists it for next launch. Matches the
   * companion app's preload.ts `widget:setOpacity` IPC handler. */
  setWidgetOpacity?: (opacity: number) => void;
  /** Live-previews the notch avatar's eye color/shape immediately while a preset is being
   * picked; `desktopCall` PUT /settings persists it for next launch. Matches the companion
   * app's preload.ts `widget:setAppearance` IPC handler. */
  setNotchAppearance?: (eyeColor: string, eyeShape: string) => void;
  /** The real global push-to-talk hotkey (RightAlt on this machine) - fires regardless of
   * whether the pill is hovered/expanded. */
  onHotkeyDown?: (callback: () => void) => () => void;
  onHotkeyUp?: (callback: () => void) => () => void;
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
