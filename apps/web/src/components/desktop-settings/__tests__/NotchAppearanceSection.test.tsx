import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockDesktopCall = vi.fn();
vi.mock('@/lib/desktopApi', () => ({
  desktopCall: (...args: unknown[]) => mockDesktopCall(...args),
}));

import NotchAppearanceSection from '@/components/desktop-settings/NotchAppearanceSection';

describe('NotchAppearanceSection', () => {
  beforeEach(() => {
    mockDesktopCall.mockReset();
  });

  it('still persists the eye color via the backend when window.bridge is absent', async () => {
    delete (window as any).bridge;
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve({ notch_eye_color: '#f4f6ff', notch_eye_shape: 'pill' });
      return Promise.resolve(null);
    });

    render(<NotchAppearanceSection />);

    const button = await screen.findByTitle('Ocean');
    fireEvent.click(button);

    await waitFor(() =>
      expect(mockDesktopCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          method: 'PUT',
          path: '/settings',
          body: expect.objectContaining({ notch_eye_color: '#4fd1ff', notch_eye_shape: 'pill' }),
        }),
      ),
    );
  });

  it("shows the backend's error message when saving fails, not a silent no-op", async () => {
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve({ notch_eye_color: '#f4f6ff', notch_eye_shape: 'pill' });
      if (req.method === 'PUT') return Promise.reject(new Error('disk full'));
      return Promise.resolve(null);
    });

    render(<NotchAppearanceSection />);
    const button = await screen.findByTitle('Ocean');
    fireEvent.click(button);

    expect(await screen.findByText(/disk full/i)).toBeInTheDocument();
  });

  it('live-previews through window.bridge.setNotchAppearance when present', async () => {
    const setNotchAppearance = vi.fn();
    (window as any).bridge = { setNotchAppearance };
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve({ notch_eye_color: '#f4f6ff', notch_eye_shape: 'pill' });
      return Promise.resolve(null);
    });

    render(<NotchAppearanceSection />);
    const button = await screen.findByTitle('Ocean');
    fireEvent.click(button);

    await waitFor(() => expect(setNotchAppearance).toHaveBeenCalledWith('#4fd1ff', 'pill'));
  });
});
