import { useState } from 'react';
import { useDesktopShell } from '@/hooks/useDesktopShell';
import { useNotchConfig } from '@/hooks/useNotchConfig';
import { NotchWidgets } from '@/components/notch/NotchWidgets';
import { VoiceCaptureBar } from '@/components/notch/VoiceCaptureBar';
import { localDesktop } from '@/lib/localDesktop';

/**
 * The floating desktop pill, loaded directly inside Nova's Electron pill window (a later task
 * points `createWidgetWindow` at this route). Ambient state is a small dot — nothing fetched
 * yet. Hovering expands it to render the configured widgets and the voice capture control;
 * moving away collapses it again. Running this route in a plain browser tab (no `window.bridge`)
 * must never throw on Electron-only IPC, so voice capture only mounts when the bridge is
 * present and this shows a clear message instead of silently pretending to work otherwise.
 */
export default function NotchPage() {
  const isDesktop = useDesktopShell();
  const { widgets } = useNotchConfig();
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      data-testid="notch-pill"
      className="w-fit rounded-full bg-background/90 border border-border px-3 py-1.5 flex flex-col gap-2"
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="w-2 h-2 rounded-full bg-primary shrink-0" />
        <span>Rivly</span>
      </div>
      {expanded && <NotchWidgets widgets={widgets} />}
      {expanded && isDesktop && (
        <VoiceCaptureBar
          onSend={async (text) => {
            await localDesktop.sendCommand(text);
          }}
        />
      )}
      {!isDesktop && <p className="text-[10px] text-muted-foreground">Voice capture: desktop app only.</p>}
    </div>
  );
}
