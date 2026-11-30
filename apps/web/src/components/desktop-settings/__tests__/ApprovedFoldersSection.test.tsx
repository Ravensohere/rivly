import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockDesktopCall = vi.fn();
vi.mock('@/lib/desktopApi', () => ({
  desktopCall: (...args: unknown[]) => mockDesktopCall(...args),
}));

import ApprovedFoldersSection from '@/components/desktop-settings/ApprovedFoldersSection';

describe('ApprovedFoldersSection', () => {
  beforeEach(() => {
    mockDesktopCall.mockReset();
  });

  it("shows the backend's error message when adding a folder fails, not a silent no-op", async () => {
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve([]);
      if (req.method === 'POST') return Promise.reject(new Error('not a directory'));
      return Promise.resolve(null);
    });

    const user = userEvent.setup();
    render(<ApprovedFoldersSection />);

    const input = await screen.findByPlaceholderText(/documents/i);
    await user.type(input, 'C:\\not\\a\\dir');
    await user.keyboard('{Enter}');

    expect(await screen.findByText(/not a directory/i)).toBeInTheDocument();
  });
});
