import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

// Same discipline as DesktopControlPage.test.tsx: stub the config hook and the widget-list
// child so these tests exercise NotchPage's own ambient/hover/no-bridge logic, not the full
// widget subtree (NotchWidgets owns its own tests).
let notchConfigResult: { widgets: string[]; setWidgets: (w: string[]) => Promise<void> } = {
  widgets: [],
  setWidgets: vi.fn(),
};

vi.mock('@/hooks/useNotchConfig', () => ({
  useNotchConfig: () => notchConfigResult,
}));

vi.mock('@/components/notch/NotchWidgets', () => ({
  NotchWidgets: ({ widgets }: { widgets: string[] }) => (
    <div data-testid="notch-widgets">{widgets.join(',')}</div>
  ),
}));

import NotchPage from '@/pages/NotchPage';

describe('NotchPage', () => {
  beforeEach(() => {
    delete (window as any).bridge;
    notchConfigResult = { widgets: [], setWidgets: vi.fn() };
  });

  it('renders a desktop-only message when window.bridge is absent', () => {
    render(<NotchPage />);
    expect(screen.getByText(/desktop app only/i)).toBeInTheDocument();
  });

  it('shows nothing broken when no widget data has loaded yet', () => {
    // mock useNotchConfig to return widgets: [] before data resolves
    render(<NotchPage />);
    expect(screen.queryByText(/undefined|NaN|error/i)).not.toBeInTheDocument();
  });

  it('does not show the desktop-only message when window.bridge is present', () => {
    (window as any).bridge = {};
    render(<NotchPage />);
    expect(screen.queryByText(/desktop app only/i)).not.toBeInTheDocument();
  });

  it('stays collapsed (no widgets rendered) in the ambient state, and expands on hover', () => {
    notchConfigResult = { widgets: ['focus', 'now_playing'], setWidgets: vi.fn() };
    render(<NotchPage />);
    expect(screen.queryByTestId('notch-widgets')).not.toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByTestId('notch-pill'));
    expect(screen.getByTestId('notch-widgets')).toHaveTextContent('focus,now_playing');

    fireEvent.mouseLeave(screen.getByTestId('notch-pill'));
    expect(screen.queryByTestId('notch-widgets')).not.toBeInTheDocument();
  });
});
