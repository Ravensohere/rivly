import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';

import { LiveTerminal } from '@/components/desktop/LiveTerminal';

// jsdom has no matchMedia; xterm.js reads it to track devicePixelRatio changes. Same per-file
// polyfill pattern as LandingPage.wrapper.test.tsx, rather than widening the shared setup file.
beforeAll(() => {
  window.matchMedia = window.matchMedia || ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList);
});

/** Replaces the global `WebSocket` constructor with a controllable fake so tests can drive the
 * socket lifecycle directly, without a real terminal-host server. Every `.send()` call is JSON
 * parsed and recorded; `open()`/`message(obj)`/`close()`/`error()` dispatch the matching browser
 * WebSocket event so `LiveTerminal`'s own listeners run exactly as they would against a real socket. */
function mockWebSocket() {
  const sentRaw: string[] = [];
  const closeSpy = vi.fn();
  let listeners: Record<string, ((ev?: unknown) => void)[]> = {
    open: [],
    message: [],
    close: [],
    error: [],
  };

  let instanceRef: FakeWebSocket | null = null;

  class FakeWebSocket {
    static OPEN = 1;
    readyState = 0;
    constructor() {
      instanceRef = this;
    }
    addEventListener(type: string, cb: (ev?: unknown) => void) {
      listeners[type]?.push(cb);
    }
    removeEventListener(type: string, cb: (ev?: unknown) => void) {
      listeners[type] = (listeners[type] ?? []).filter((l) => l !== cb);
    }
    send(data: string) {
      sentRaw.push(data);
    }
    close() {
      closeSpy();
      this.readyState = 3;
      listeners.close.forEach((l) => l());
    }
  }

  (globalThis as any).WebSocket = FakeWebSocket;

  const instance = {
    open: async () => {
      await act(async () => {
        instanceRef!.readyState = FakeWebSocket.OPEN;
        listeners.open.forEach((l) => l());
      });
    },
    message: (obj: unknown) => {
      act(() => {
        listeners.message.forEach((l) => l({ data: JSON.stringify(obj) }));
      });
    },
    close: () => {
      act(() => {
        listeners.close.forEach((l) => l());
      });
    },
    error: () => {
      act(() => {
        listeners.error.forEach((l) => l());
      });
    },
  };

  return {
    sent: () => sentRaw.map((raw) => JSON.parse(raw)),
    instance,
    closeSpy,
  };
}

/** Replaces the global `ResizeObserver` (normally the no-op stub in vitest.setup.ts, which never
 * actually invokes its callback) with one that captures the callback `LiveTerminal` registers, so
 * a test can fire a resize synchronously - including one that happens before the socket opens,
 * exactly like the real browser's immediate first-observe callback. */
function mockResizeObserver() {
  let callback: (() => void) | null = null;
  class FakeResizeObserver {
    constructor(cb: () => void) {
      callback = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as any).ResizeObserver = FakeResizeObserver;
  return { trigger: () => act(() => callback!()) };
}

describe('LiveTerminal', () => {
  const OriginalResizeObserver = globalThis.ResizeObserver;
  afterEach(() => {
    (globalThis as any).ResizeObserver = OriginalResizeObserver;
  });


  it('creates the pane over the websocket, writes keystrokes, and renders host data', async () => {
    const { sent, instance } = mockWebSocket();
    const { container } = render(
      <LiveTerminal wsUrl="ws://localhost:8766" paneId={7} callSign="GT1" cliTool="claude-code" />,
    );
    await instance.open();
    expect(sent()).toContainEqual({ type: 'create', paneId: 7, callSign: 'GT1', cliTool: 'claude-code' });

    // Drive the real keystroke-to-host path (term.onData) through xterm's own hidden helper
    // textarea - the element a real keypress actually lands on - rather than invoking xterm's
    // internal handler directly. xterm.js (6.x) turns an 'insertText' InputEvent on this textarea
    // into terminal data via its own _inputEvent handler, so this is the same path a real keypress
    // takes in a browser.
    const helperTextarea = container.querySelector('.xterm-helper-textarea') as HTMLTextAreaElement;
    helperTextarea.focus();
    act(() => {
      helperTextarea.dispatchEvent(
        new InputEvent('input', { data: 'x', inputType: 'insertText', bubbles: true, cancelable: true }),
      );
    });
    await waitFor(() => expect(sent()).toContainEqual({ type: 'write', paneId: 7, data: 'x' }));

    instance.message({ type: 'data', paneId: 7, data: 'hello\r\n' });
    // xterm.js parses and renders written data asynchronously (its own internal write queue),
    // so the DOM update lands a tick after term.write() returns - waitFor covers that.
    await waitFor(() => expect(screen.getByTestId('live-terminal')).toHaveTextContent('hello'));
  });

  it('closes the websocket and disposes the terminal on unmount', async () => {
    const { instance, closeSpy } = mockWebSocket();
    const { unmount } = render(<LiveTerminal wsUrl="ws://localhost:8766" paneId={7} callSign="GT1" cliTool="claude-code" />);
    await instance.open();
    unmount();
    expect(closeSpy).toHaveBeenCalled();
  });

  it("shows a clear unreachable state when the websocket errors before opening", async () => {
    const { instance } = mockWebSocket();
    render(<LiveTerminal wsUrl="ws://localhost:8766" paneId={7} callSign="GT1" cliTool="claude-code" />);
    instance.error();
    expect(screen.getByText(/unreachable|can't reach/i)).toBeInTheDocument();
  });

  it('does not throw sending a resize before the socket opens, and sends resize once it does', async () => {
    const { sent, instance } = mockWebSocket();
    const { trigger } = mockResizeObserver();
    render(<LiveTerminal wsUrl="ws://localhost:8766" paneId={7} callSign="GT1" cliTool="claude-code" />);

    // ResizeObserver fires once immediately on observe(), well before the socket reaches OPEN -
    // this must not throw (a raw socket.send() on a CONNECTING socket throws InvalidStateError)
    // and must not send anything yet.
    expect(() => trigger()).not.toThrow();
    expect(sent()).toEqual([]);

    await instance.open();
    trigger();
    expect(sent()).toContainEqual({ type: 'resize', paneId: 7, cols: expect.any(Number), rows: expect.any(Number) });
  });

  it('shows a clear lost-connection state when the socket closes without an explicit exit message', async () => {
    const { instance } = mockWebSocket();
    render(<LiveTerminal wsUrl="ws://localhost:8766" paneId={7} callSign="GT1" cliTool="claude-code" />);
    await instance.open();
    instance.close();
    expect(screen.getByText(/lost|disconnected/i)).toBeInTheDocument();
  });
});
