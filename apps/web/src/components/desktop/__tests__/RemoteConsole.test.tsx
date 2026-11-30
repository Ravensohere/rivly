import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

/** Stubs `LiveTerminal` to a marker, same discipline as NotchPage.test.tsx mocking
 * VoiceCaptureBar: this file exercises only PaneView's mode-branch choice (local -> LiveTerminal,
 * cloud -> the existing polled view), not LiveTerminal's own internals (Task 1 owns those). */
vi.mock('@/components/desktop/LiveTerminal', () => ({
  LiveTerminal: () => <div data-testid="live-terminal-stub" />,
}));

const desktopCallMock = vi.fn();
vi.mock('@/lib/desktopApi', () => ({
  desktopCall: (...args: unknown[]) => desktopCallMock(...args),
}));

// RemoteConsole reads LOCAL_DESKTOP_URL to build LiveTerminal's wsUrl; a defined value here mirrors
// the real local-mode configuration (see DesktopControlPage.tsx deriving ctx.mode from this same export).
vi.mock('@/lib/localDesktop', () => ({ LOCAL_DESKTOP_URL: 'http://127.0.0.1:8765' }));

import { TerminalsPanel } from '@/components/desktop/RemoteConsole';

const PANE = { id: 1, call_sign: 'GT1', cli_tool: 'claude', status: 'idle', submission_state: '', project_path: null };

describe('TerminalsPanel / PaneView mode branch', () => {
  beforeEach(() => {
    desktopCallMock.mockReset();
    desktopCallMock.mockImplementation(async (_ctx: unknown, req: { path: string }) => {
      if (req.path === '/panes') return [PANE];
      if (req.path.endsWith('/output')) return { lines: [] };
      return {};
    });
  });

  it('renders LiveTerminal in local mode and the polled view in cloud mode', async () => {
    const { unmount } = render(<TerminalsPanel ctx={{ mode: 'local' }} shellConnected={null} />);
    fireEvent.click(await screen.findByText('GT1'));
    expect(await screen.findByTestId('live-terminal-stub')).toBeInTheDocument();
    unmount();

    render(
      <TerminalsPanel
        ctx={{ mode: 'cloud', pairing: { workerUrl: 'https://w.example.com', deviceId: 'd1', secret: 's1' } }}
        shellConnected={null}
      />,
    );
    fireEvent.click(await screen.findByText('GT1'));
    expect(await screen.findByPlaceholderText(/Tell GT1 what to do/i)).toBeInTheDocument();
    expect(screen.queryByTestId('live-terminal-stub')).not.toBeInTheDocument();
  });
});
