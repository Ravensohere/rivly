import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockDesktopCall = vi.fn();
vi.mock('@/lib/desktopApi', () => ({
  desktopCall: (...args: unknown[]) => mockDesktopCall(...args),
}));

import WidgetAppearanceSection from '@/components/desktop-settings/WidgetAppearanceSection';

describe('WidgetAppearanceSection', () => {
  beforeEach(() => {
    mockDesktopCall.mockReset();
  });

  it('still persists opacity via the backend when window.bridge is absent', async () => {
    delete window.bridge;
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve({ widget_opacity: 1, widget_x: 100, widget_y: 200 });
      return Promise.resolve(null);
    });

    render(<WidgetAppearanceSection />);

    const slider = await screen.findByRole('slider');
    fireEvent.change(slider, { target: { value: '0.5' } });

    await waitFor(() =>
      expect(mockDesktopCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          method: 'PUT',
          path: '/settings',
          body: expect.objectContaining({ widget_opacity: expect.any(Number) }),
        }),
      ),
    );
  });

  it("shows the backend's error message when saving opacity fails, not a silent no-op", async () => {
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve({ widget_opacity: 1, widget_x: null, widget_y: null });
      if (req.method === 'PUT') return Promise.reject(new Error('disk full'));
      return Promise.resolve(null);
    });

    render(<WidgetAppearanceSection />);
    const slider = await screen.findByRole('slider');
    fireEvent.change(slider, { target: { value: '0.5' } });

    expect(await screen.findByText(/disk full/i)).toBeInTheDocument();
  });

  it('shows the saved widget position read-only', async () => {
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve({ widget_opacity: 0.8, widget_x: 42, widget_y: 99 });
      return Promise.resolve(null);
    });

    render(<WidgetAppearanceSection />);
    expect(await screen.findByText(/42.*99/)).toBeInTheDocument();
  });
});
