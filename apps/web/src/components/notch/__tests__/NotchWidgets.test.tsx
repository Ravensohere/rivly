import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

// usePolled's own polling/fetch behavior is covered elsewhere (it's shared with OfficePanel);
// here it's stubbed to a controllable canned result so these tests exercise only NotchWidgets'
// own per-widget "nothing to show yet" logic.
let focusResult: any = { data: null, error: null, refresh: vi.fn() };
let tasksResult: any = { data: null, error: null, refresh: vi.fn() };

vi.mock('@/components/desktop/RemoteConsole', () => ({
  usePolled: vi.fn((fetcher: () => Promise<unknown>) => {
    // Distinguish focus vs tasks by the path baked into the fetcher's toString() — both call
    // the same desktopCall mock, so this is simpler than threading a second mock through.
    const src = fetcher.toString();
    return src.includes('/focus/active') ? focusResult : tasksResult;
  }),
}));

vi.mock('@/lib/desktopApi', () => ({
  desktopCall: vi.fn(),
}));

let bridgeResult = false;
vi.mock('@/hooks/useDesktopShell', () => ({
  useDesktopShell: () => bridgeResult,
}));

import { NotchWidgets } from '@/components/notch/NotchWidgets';

describe('NotchWidgets', () => {
  beforeEach(() => {
    focusResult = { data: null, error: null, refresh: vi.fn() };
    tasksResult = { data: null, error: null, refresh: vi.fn() };
    bridgeResult = false;
  });

  it('renders nothing broken for an empty widget list', () => {
    const { container } = render(<NotchWidgets widgets={[]} />);
    expect(container.textContent).toBe('');
  });

  it('ignores unknown widget ids instead of crashing', () => {
    const { container } = render(<NotchWidgets widgets={['not_a_real_widget']} />);
    expect(container.textContent).toBe('');
  });

  it('renders nothing for focus/upcoming_tasks before their data has loaded', () => {
    render(<NotchWidgets widgets={['focus', 'upcoming_tasks']} />);
    expect(screen.queryByText(/undefined|NaN|error/i)).not.toBeInTheDocument();
  });

  it('shows the focus widget once a session is active', () => {
    focusResult = { data: { intention: 'Write the report', duration_seconds: 1500, status: 'running' }, error: null, refresh: vi.fn() };
    render(<NotchWidgets widgets={['focus']} />);
    expect(screen.getByText('Write the report')).toBeInTheDocument();
  });

  it('shows now_playing not at all when outside the Electron shell', () => {
    bridgeResult = false;
    render(<NotchWidgets widgets={['now_playing']} />);
    expect(screen.queryByText(/—/)).not.toBeInTheDocument();
  });
});
