
import { fetchWithAuth } from "@/lib/api";

export type WaitlistStatus = 'pending' | 'approved' | 'rejected';

export interface WaitlistEntry {
  id: string;
  email: string;
  status: WaitlistStatus;
  joined_at: string;
  user_id: string | null;
  motivation?: string;
  user_type?: string;
  phone?: string;
  approved_by?: string | null;
  approved_at?: string | null;
}

export const getWaitlistStatus = async (email: string): Promise<WaitlistStatus | null> => {
  try {
    const workerUrl = import.meta.env.VITE_WORKER_URL || 'https://rivly-api.ravenso-here.workers.dev';
    const response = await fetch(`${workerUrl}/api/waitlist/status?email=${encodeURIComponent(email)}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json'
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Waitlist check failed: ${response.status} ${response.statusText}`, errorText);
      throw new Error(`Server returned ${response.status}: ${errorText}`);
    }

    const data = await response.json();
    if (data.inWaitlist && data.status) {
      return data.status as WaitlistStatus;
    }

    // Explicitly return null if not in waitlist or not_found
    return null;
  } catch (error) {
    console.error('Error in getWaitlistStatus:', error);
    // Re-throw so the UI can see the error
    throw error;
  }
};

// The three functions below are admin-only and go through
// worker/src/routes/adminWaitlist.ts, which derives admin status from the
// verified server-side session (requireAdmin) - not from anything the
// frontend asserts. AdminDashboard.tsx previously checked `user.email`
// client-side before calling Supabase directly; that never actually
// protected the write, since Supabase was reachable without it.

export const getWaitlistEntries = async (): Promise<WaitlistEntry[]> => {
  const { entries } = await fetchWithAuth('/admin/waitlist');
  return entries as WaitlistEntry[];
};

export const updateWaitlistStatus = async (
  id: string,
  status: WaitlistStatus,
  approved_by?: string | null,
  // approved_at is no longer accepted from the caller - the worker computes
  // it server-side so a client can't backdate an approval.
  _approved_at?: string | null,
) => {
  await fetchWithAuth(`/admin/waitlist/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status, approved_by }),
  });
};

export const deleteWaitlistEntry = async (id: string) => {
  await fetchWithAuth(`/admin/waitlist/${encodeURIComponent(id)}`, { method: 'DELETE' });
};
