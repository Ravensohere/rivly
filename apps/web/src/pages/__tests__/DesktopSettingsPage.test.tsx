import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

// Same discipline as NotchPage.test.tsx: stub each section so this test exercises only
// DesktopSettingsPage's own no-bridge/assembly logic, not the sections' own desktopCall fetches
// (each section owns its own tests).
vi.mock('@/components/desktop-settings/ApprovedFoldersSection', () => ({
  default: () => <div data-testid="approved-folders-section" />,
}));
vi.mock('@/components/desktop-settings/DictionarySection', () => ({
  default: () => <div data-testid="dictionary-section" />,
}));
vi.mock('@/components/desktop-settings/WidgetAppearanceSection', () => ({
  default: () => <div data-testid="widget-appearance-section" />,
}));

import DesktopSettingsPage from '@/pages/DesktopSettingsPage';

describe('DesktopSettingsPage', () => {
  beforeEach(() => {
    delete (window as any).bridge;
  });

  it('shows a clear desktop-only message when window.bridge is absent', () => {
    render(<DesktopSettingsPage />);
    expect(screen.getByText(/desktop app only/i)).toBeInTheDocument();
  });

  it('renders all three settings sections when window.bridge is present', () => {
    (window as any).bridge = {};
    render(<DesktopSettingsPage />);
    expect(screen.getByTestId('approved-folders-section')).toBeInTheDocument();
    expect(screen.getByTestId('dictionary-section')).toBeInTheDocument();
    expect(screen.getByTestId('widget-appearance-section')).toBeInTheDocument();
  });
});
