import { useCallback, useEffect, useRef, useState } from 'react';
import { useDesktopShell } from '@/hooks/useDesktopShell';
import { useNotchConfig } from '@/hooks/useNotchConfig';
import { NotchWidgets } from '@/components/notch/NotchWidgets';
import { VoiceCaptureBar, type VoiceCaptureHandle, type AvatarState } from '@/components/notch/VoiceCaptureBar';
import { RivaAvatar, type RivaAvatarState } from '@/components/riva/RivaAvatar';
import { useAvatarSettings } from '@/lib/avatarSettings';
import { localDesktop } from '@/lib/localDesktop';

/** VoiceCaptureBar only knows 'idle'|'listening'|'processing'|'error' - the real RivaAvatar has
 * more states (speaking/success/mood states) this integration doesn't drive yet. */
const AVATAR_STATE_MAP: Record<AvatarState, RivaAvatarState> = {
  idle: 'idle',
  listening: 'listening',
  processing: 'thinking',
  error: 'error',
};

const DOUBLE_CLICK_MS = 350;

/**
 * The floating desktop pill, loaded directly inside Nova's Electron pill window (a later task
 * points `createWidgetWindow` at this route). Ambient state is a small dot — nothing fetched
 * yet. Hovering expands it to render the configured widgets and the voice capture control;
 * moving away collapses it again, unless `sticky` (an in-progress recording/transcription or an
 * unsent edited transcript) says otherwise. Running this route in a plain browser tab (no
 * `window.bridge`) must never throw on Electron-only IPC, so voice capture only mounts when the
 * bridge is present and this shows a clear message instead of silently pretending to work
 * otherwise.
 */
export default function NotchPage() {
  const isDesktop = useDesktopShell();
  const { widgets } = useNotchConfig();
  const [avatarSettings] = useAvatarSettings();
  const [hovering, setHovering] = useState(false);
  // Critical 4: a stray cursor move must never unmount VoiceCaptureBar mid-recording (discards
  // the user's unsent transcript and leaks an open mic — useRecorderTranscribe has its own
  // unmount cleanup for that, but only if it doesn't unmount at all while it matters). The panel
  // stays expanded while sticky, regardless of hover state.
  const [sticky, setSticky] = useState(false);
  const [avatarState, setAvatarState] = useState<AvatarState>('idle');
  const expanded = hovering || sticky;
  const pillRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<VoiceCaptureHandle>(null);

  // No separate mic button, matching Nixi: the avatar itself is the only control. Click toggles
  // recording; the real global hotkey (push-to-talk) works the same regardless of hover state.
  useEffect(() => {
    if (!isDesktop) return;
    const offDown = window.bridge?.onHotkeyDown?.(() => voiceRef.current?.startRecord());
    const offUp = window.bridge?.onHotkeyUp?.(() => voiceRef.current?.stopRecord());
    return () => {
      offDown?.();
      offUp?.();
    };
  }, [isDesktop]);

  // Critical 1: the real pill is a small, fixed-size (`resizable: false`) Electron window — it
  // never grows to fit this page's CSS on its own. Measure the actual rendered box and tell the
  // shell to resize the real OS window to match, debounced so layout churn (async widget data
  // arriving, the transcript textarea appearing) doesn't spam IPC with every intermediate frame.
  useEffect(() => {
    if (!isDesktop || !pillRef.current) return;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    // contentRect excludes this element's own padding/border; borderBoxSize is what the element
    // actually occupies on screen. The +10 matches App.tsx's `.app-shell` padding-top, an ancestor
    // offset no ResizeObserver on this element alone can see.
    const SHELL_TOP_OFFSET = 10;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const box = entry.borderBoxSize?.[0];
      const width = box ? box.inlineSize : entry.contentRect.width;
      const height = (box ? box.blockSize : entry.contentRect.height) + SHELL_TOP_OFFSET;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        window.bridge?.setWidgetSize(Math.ceil(width), Math.ceil(height));
      }, 50);
    });
    observer.observe(pillRef.current);
    return () => {
      if (debounce) clearTimeout(debounce);
      observer.disconnect();
    };
  }, [isDesktop]);

  // Critical 2: the pill is frameless and not draggable via CSS (`-webkit-app-region: drag`
  // broke click handling on it in the companion Electron app — see its main.ts), so the
  // renderer tracks its own mousedown/mousemove/mouseup and forwards screen-space deltas.
  const dragLastRef = useRef<{ x: number; y: number } | null>(null);

  const onDragMove = useCallback((e: MouseEvent) => {
    const last = dragLastRef.current;
    if (!last) return;
    const dx = e.screenX - last.x;
    const dy = e.screenY - last.y;
    dragLastRef.current = { x: e.screenX, y: e.screenY };
    if (dx !== 0 || dy !== 0) window.bridge?.dragWindowBy(dx, dy);
  }, []);

  const onDragUp = useCallback(() => {
    dragLastRef.current = null;
    window.removeEventListener('mousemove', onDragMove);
    window.removeEventListener('mouseup', onDragUp);
  }, [onDragMove]);

  const onAmbientMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (!isDesktop || e.button !== 0) return;
      dragLastRef.current = { x: e.screenX, y: e.screenY };
      window.addEventListener('mousemove', onDragMove);
      window.addEventListener('mouseup', onDragUp);
    },
    [isDesktop, onDragMove, onDragUp],
  );

  // Single click toggles recording; double-click opens the real Rivly site instead (matching
  // MERGE_LOG.md's documented double-click trigger). A short timer disambiguates them so a
  // single click doesn't fire immediately and get followed by an unwanted toggle-back.
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onAmbientClick = useCallback(() => {
    if (!isDesktop) return;
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      localDesktop.openRivly().catch(() => {});
      return;
    }
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      voiceRef.current?.toggleRecord();
    }, DOUBLE_CLICK_MS);
  }, [isDesktop]);
  useEffect(() => () => {
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
  }, []);

  useEffect(
    () => () => {
      window.removeEventListener('mousemove', onDragMove);
      window.removeEventListener('mouseup', onDragUp);
    },
    [onDragMove, onDragUp],
  );

  // Critical 3: the pill window is created transparent — Electron transparency on Windows only
  // holds when nothing in the loaded page paints an opaque html/body/#root background, but
  // index.css sets an opaque gradient background for every other route. Scoping this to a class
  // toggled only while this route is mounted keeps every other route's background untouched.
  useEffect(() => {
    document.body.classList.add('notch-route');
    return () => document.body.classList.remove('notch-route');
  }, []);

  return (
    <div
      ref={pillRef}
      data-testid="notch-pill"
      // Fixed near-black like Nova's own pill (#06060a) - the notch is an OS-level overlay, not
      // tied to the page's light/dark theme, so it stays dark regardless of which theme Rivly is in.
      style={{ background: expanded ? 'rgba(6, 6, 10, 0.82)' : 'rgba(6, 6, 10, 0.88)' }}
      className={
        expanded
          ? 'w-fit rounded-3xl backdrop-blur-2xl border border-white/10 shadow-xl px-4 py-3 flex flex-col gap-2'
          : 'w-fit rounded-full backdrop-blur-xl border border-white/10 px-3 py-1.5 flex flex-col gap-2'
      }
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
    >
      <div
        className="flex items-center justify-center cursor-move"
        onMouseDown={onAmbientMouseDown}
        onClick={onAmbientClick}
      >
        <RivaAvatar
          state={AVATAR_STATE_MAP[avatarState]}
          pillColor={avatarSettings.pillColor}
          eyeColor={avatarSettings.eyeColor}
          trackCursor={avatarSettings.trackCursor}
          motionIntensity={avatarSettings.motionIntensity}
          size={40}
        />
      </div>
      {expanded && <NotchWidgets widgets={widgets} />}
      {isDesktop && (
        <VoiceCaptureBar
          ref={voiceRef}
          visible={expanded}
          onSend={async (text) => {
            await localDesktop.sendCommand(text);
          }}
          onStickyChange={setSticky}
          onAvatarStateChange={setAvatarState}
        />
      )}
      {!isDesktop && <p className="text-[10px] text-muted-foreground">Voice capture: desktop app only.</p>}
    </div>
  );
}
