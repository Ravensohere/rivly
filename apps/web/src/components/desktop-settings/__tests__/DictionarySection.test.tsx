import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockDesktopCall = vi.fn();
vi.mock('@/lib/desktopApi', () => ({
  desktopCall: (...args: unknown[]) => mockDesktopCall(...args),
}));

import DictionarySection from '@/components/desktop-settings/DictionarySection';

describe('DictionarySection', () => {
  beforeEach(() => {
    mockDesktopCall.mockReset();
  });

  it('renders 200 entries without breaking', async () => {
    const entries = Array.from({ length: 200 }, (_, i) => ({ id: i, word: `word-${i}` }));
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve(entries);
      return Promise.resolve(null);
    });

    render(<DictionarySection />);
    expect(await screen.findAllByRole('listitem')).toHaveLength(200);
  });

  it("shows the backend's error message when adding a word fails, not a silent no-op", async () => {
    mockDesktopCall.mockImplementation((_ctx: unknown, req: { method: string }) => {
      if (req.method === 'GET') return Promise.resolve([]);
      if (req.method === 'POST') return Promise.reject(new Error('word already exists'));
      return Promise.resolve(null);
    });

    const user = userEvent.setup();
    render(<DictionarySection />);

    const input = await screen.findByPlaceholderText(/ravenso/i);
    await user.type(input, 'Ravenso');
    await user.keyboard('{Enter}');

    expect(await screen.findByText(/word already exists/i)).toBeInTheDocument();
  });
});
