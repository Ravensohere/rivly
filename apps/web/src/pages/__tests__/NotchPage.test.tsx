import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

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

// Same discipline: stub useNotchAppearance so these tests don't make a real desktopCall fetch
// (NotchAppearanceSection/useNotchAppearance.test.ts own that hook's own behavior).
let notchAppearanceResult: { eyeColor: string; eyeShape: 'pill' | 'round' | 'almond' } = {
  eyeColor: '#f4f6ff',
  eyeShape: 'pill',
};
vi.mock('@/hooks/useNotchAppearance', () => ({
  useNotchAppearance: () => notchAppearanceResult,
}));

vi.mock('@/components/notch/NotchWidgets', () => ({
  NotchWidgets: ({ widgets }: { widgets: string[] }) => (
    <div data-testid="notch-widgets">{widgets.join(',')}</div>
  ),
}));

// Same discipline: stub VoiceCaptureBar so the sticky-expand test below exercises only
// NotchPage's own hover/sticky logic, not the real recorder/transcribe flow (that's
// VoiceCaptureBar.test.tsx's job). Exposes a button to drive onStickyChange directly.
let capturedOnStickyChange: ((sticky: boolean) => void) | null = null;
vi.mock('@/components/notch/VoiceCaptureBar', () => ({
  VoiceCaptureBar: ({ onStickyChange }: { onStickyChange?: (sticky: boolean) => void }) => {
    capturedOnStickyChange = onStickyChange ?? null;
    return <div data-testid="voice-capture-bar-stub" />;
  },
}));

import NotchPage from '@/pages/NotchPage';

describe('NotchPage', () => {
  beforeEach(() => {
    delete (window as any).bridge;
    notchConfigResult = { widgets: [], setWidgets: vi.fn() };
    notchAppearanceResult = { eyeColor: '#f4f6ff', eyeShape: 'pill' };
    capturedOnStickyChange = null;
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

  it('stays expanded on mouse-leave while VoiceCaptureBar reports sticky (recording/transcribing/unsent text)', () => {
    (window as any).bridge = {};
    notchConfigResult = { widgets: ['focus'], setWidgets: vi.fn() };
    render(<NotchPage />);

    fireEvent.mouseEnter(screen.getByTestId('notch-pill'));
    expect(screen.getByTestId('notch-widgets')).toBeInTheDocument();

    // Simulate VoiceCaptureBar reporting it's now sticky (e.g. mid-recording).
    act(() => capturedOnStickyChange?.(true));
    fireEvent.mouseLeave(screen.getByTestId('notch-pill'));
    expect(screen.getByTestId('notch-widgets')).toBeInTheDocument();
    expect(screen.getByTestId('voice-capture-bar-stub')).toBeInTheDocument();

    // Once sticky clears (sent/discarded), a mouse-leave collapses it normally again.
    act(() => capturedOnStickyChange?.(false));
    fireEvent.mouseLeave(screen.getByTestId('notch-pill'));
    expect(screen.queryByTestId('notch-widgets')).not.toBeInTheDocument();
  });
});
