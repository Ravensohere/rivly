import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

type ConnectionState = 'connecting' | 'open' | 'closed' | 'error';

/** A real PTY terminal rendered with xterm.js over a direct WebSocket into terminal-host, with no
 * `ctx`/`desktopCall` dependency; the caller resolves `wsUrl` before rendering this. Mirrors
 * Nova's own `PaneView.tsx` xterm lifecycle (same `Terminal`/`FitAddon` options, same
 * ResizeObserver-driven `fit()`, same disposal on unmount), swapping Electron's `window.bridge`
 * IPC for terminal-host's websocket protocol (`create`/`write`/`resize`/`data`/`exit`). */
export function LiveTerminal({
  wsUrl,
  paneId,
  callSign,
  cliTool,
}: {
  wsUrl: string;
  paneId: number;
  callSign: string;
  cliTool: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [exited, setExited] = useState(false);

  useEffect(() => {
    setConnectionState('connecting');
    setExited(false);

    const term = new Terminal({ fontSize: 13, theme: { background: '#0b0d12' } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    if (containerRef.current) term.open(containerRef.current);
    fit.fit();

    const socket = new WebSocket(wsUrl);

    const onOpen = () => {
      setConnectionState('open');
      socket.send(JSON.stringify({ type: 'create', paneId, callSign, cliTool }));
      // terminal-host has no scrollback replay on reattach - without this, a healthy-but-silent
      // terminal (connected, nothing new to print yet) looks visually identical to a broken one.
      // Runs once per socket (this effect creates exactly one socket per mount/dep-change), not on
      // every reconnect attempt - there is no reconnect logic here.
      term.writeln('\x1b[90m— attached; no scrollback replay, press Enter to redraw the prompt —\x1b[0m');
    };
    const onMessage = (ev: MessageEvent) => {
      let msg: any;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg?.paneId !== paneId) return;
      if (msg.type === 'data') term.write(msg.data);
      else if (msg.type === 'exit') setExited(true);
    };
    const onClose = () => setConnectionState((s) => (s === 'open' ? 'closed' : 'error'));
    const onError = () => setConnectionState('error');

    socket.addEventListener('open', onOpen);
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', onClose);
    socket.addEventListener('error', onError);

    // ResizeObserver fires once immediately on observe(), and a user can type, before the socket
    // has actually reached OPEN - sending on a CONNECTING socket throws InvalidStateError, so every
    // send() site guards on readyState rather than relying on connectionState (set via React state,
    // not necessarily flushed yet when these fire).
    const onData = (data: string) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'write', paneId, data }));
    };
    term.onData(onData);

    const resizeObserver = new ResizeObserver(() => {
      fit.fit();
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'resize', paneId, cols: term.cols, rows: term.rows }));
      }
    });
    if (containerRef.current) resizeObserver.observe(containerRef.current);

    return () => {
      socket.removeEventListener('open', onOpen);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onClose);
      socket.removeEventListener('error', onError);
      socket.close();
      resizeObserver.disconnect();
      term.dispose();
    };
  }, [wsUrl, paneId, callSign, cliTool]);

  const statusText =
    connectionState === 'connecting'
      ? 'Connecting to terminal host…'
      : connectionState === 'error'
        ? 'Terminal host unreachable.'
        : exited
          ? 'Terminal exited'
          : connectionState === 'closed'
            ? 'Connection to terminal host lost.'
            : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {statusText && (
        <span role="status" aria-live="polite" style={{ fontSize: 11, color: '#8b93a7' }}>{statusText}</span>
      )}
      <div ref={containerRef} data-testid="live-terminal" style={{ height: 320, padding: 4 }} />
    </div>
  );
}
