import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/lib/api', () => ({
  api: {
    family: {
      listMembers: vi.fn(),
      invite: vi.fn(),
      acceptInvite: vi.fn(),
      revokeMember: vi.fn(),
      setPermissions: vi.fn(),
      listReminders: vi.fn(),
      createReminder: vi.fn(),
      markDueNow: vi.fn(),
      ack: vi.fn(),
      overview: vi.fn(),
      entitlements: vi.fn(),
    },
  },
}));

import { FamilyPanel } from '@/components/desktop/FamilyPanel';
import { api } from '@/lib/api';

beforeEach(() => {
  vi.clearAllMocks();
  (api.family.listMembers as any).mockResolvedValue({ members: [] });
  (api.family.listReminders as any).mockResolvedValue({ reminders: [] });
  (api.family.overview as any).mockResolvedValue({ overview: [] });
  (api.family.entitlements as any).mockResolvedValue({ used: 0, limit: 3, remaining: 3, tier: 'free' });
});

describe('FamilyPanel', () => {
  it('loads members, reminders and entitlements on mount', async () => {
    (api.family.listMembers as any).mockResolvedValue({
      members: [{ id: 'm1', name: 'Mom', relationship: 'mother', status: 'accepted' }],
    });

    render(<FamilyPanel />);

    expect(await screen.findByText(/Mom \(mother\)/)).toBeInTheDocument();
    expect(screen.getByText('0 of 3 invited on your plan')).toBeInTheDocument();
  });

  it('invites a member and shows the one-time invite token', async () => {
    (api.family.invite as any).mockResolvedValue({
      member: { id: 'm2', name: 'Dad', relationship: null, status: 'invited' },
      invite_token: 'abc123',
    });

    render(<FamilyPanel />);
    await screen.findByText('No one invited yet.');

    fireEvent.change(screen.getByPlaceholderText('Name'), { target: { value: 'Dad' } });
    fireEvent.click(screen.getByText('Invite'));

    await waitFor(() => expect(api.family.invite).toHaveBeenCalledWith({ name: 'Dad', relationship: undefined }));
    expect(await screen.findByText(/abc123/)).toBeInTheDocument();
  });

  it('shows a due-now occurrence and acks it', async () => {
    (api.family.overview as any).mockResolvedValue({
      overview: [
        {
          reminder_id: 'r1',
          label: 'Blood pressure pill',
          family_member_name: 'Mom',
          occurrence_id: 'o1',
          scheduled_for: '2026-12-17T08:00:00Z',
          status: 'pending',
        },
      ],
    });
    (api.family.ack as any).mockResolvedValue({ occurrence: { id: 'o1', status: 'confirmed' } });

    render(<FamilyPanel />);
    await screen.findByText(/Blood pressure pill — Mom/);

    fireEvent.click(screen.getByText('Done'));

    await waitFor(() => expect(api.family.ack).toHaveBeenCalledWith('r1', 'o1'));
  });

  it('revokes a member', async () => {
    (api.family.listMembers as any).mockResolvedValue({
      members: [{ id: 'm1', name: 'Mom', relationship: 'mother', status: 'accepted' }],
    });
    (api.family.revokeMember as any).mockResolvedValue({ member: { id: 'm1', status: 'revoked' } });

    render(<FamilyPanel />);
    await screen.findByText(/Mom \(mother\)/);

    fireEvent.click(screen.getByText('Revoke'));

    await waitFor(() => expect(api.family.revokeMember).toHaveBeenCalledWith('m1'));
  });

  it('surfaces a load error instead of staying stuck on Loading', async () => {
    (api.family.listMembers as any).mockRejectedValue(new Error('network down'));

    render(<FamilyPanel />);

    expect(await screen.findByText('network down')).toBeInTheDocument();
  });
});
