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

import { ApprovalsPanel, TerminalsPanel } from '@/components/desktop/RemoteConsole';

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

  // ── Desktop Control visual direction (Task 10): font-mono for the call sign (a literal,
  // typed thing) and a chip shape for the status label instead of bare colored text — see
  // docs/superpowers/references/2026-12-07-desktop-control-direction.md recommendations 1-2. ──
  it('renders the pane row call sign in font-mono and the status label as a chip', async () => {
    render(<TerminalsPanel ctx={{ mode: 'local' }} shellConnected={null} />);
    expect((await screen.findByText('GT1')).className).toContain('font-mono');
    const chip = await screen.findByText('idle');
    expect(chip.className).toContain('rounded-full');
    expect(chip.className).toContain('bg-current/10');
  });

  it('renders the send-command input in font-mono', async () => {
    render(<TerminalsPanel ctx={{ mode: 'cloud', pairing: { workerUrl: 'https://w.example.com', deviceId: 'd1', secret: 's1' } }} shellConnected={null} />);
    fireEvent.click(await screen.findByText('GT1'));
    const input = await screen.findByPlaceholderText(/Tell GT1 what to do/i);
    expect(input.className).toContain('font-mono');
  });
});

describe('ApprovalsPanel risk chip', () => {
  it('renders the risk-level label as a chip (rounded badge), not bare colored text', () => {
    render(
      <ApprovalsPanel
        ctx={{ mode: 'local' }}
        approvals={[{ id: 1, pane_id: null, action_description: 'rm -rf /tmp', risk_level: 'high', status: 'pending' }]}
        error={null}
        onDecided={vi.fn()}
      />,
    );
    const chip = screen.getByText('high risk');
    expect(chip.className).toContain('rounded-full');
    expect(chip.className).toContain('bg-current/10');
  });
});
