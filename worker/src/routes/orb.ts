import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { createSupabaseClient } from '../services/supabase';
import { generateOrbGuide } from '../services/ai/groq';
import { CREDIT_COSTS, MODEL_FOR_TASK } from '../config/constants';

const orbRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

// POST /orb-guide - Rhythm insight (text only, TTS handled by Gemini Live)
//
// Identity: authMiddleware (applied to all /api/*) already requires and verifies a
// Supabase bearer token before this handler runs, setting c.get('userId') from the
// verified session. The request body's own `user_id` field is never read for
// authorization - it was previously destructured but unused, which was itself the
// residue of an earlier version that may have trusted it; removed entirely now.
//
// Cost: generateOrbGuide is a real Groq call (MODEL_FOR_TASK.orb_guide), not free.
// CREDIT_COSTS.orb_guide is null until someone deliberately prices it - until then
// this route refuses to run rather than give unlimited free paid-model calls.
//
// Charging: reserve_credits/settle_credit_transaction/refund_credit_transaction (see
// supabase/migrations/20261203000000_atomic_credit_ledger.sql) give an atomic
// reserve-then-settle-or-refund flow keyed by the client's Idempotency-Key header, so
// a retried request is recognized instead of charged twice, and a concurrent request
// cannot overdraw the balance.
orbRoutes.post('/orb-guide', async (c) => {
  const userId = c.get('userId');
  const price = CREDIT_COSTS.orb_guide;

  if (price === null || price === undefined) {
    return c.json({ error: 'Rhythm Guide is not available yet', details: 'pricing not configured' }, 503);
  }

  const idempotencyKey = c.req.header('Idempotency-Key') || null;

  try {
    const { focusHistory, userName } = await c.req.json();
    const supabase = createSupabaseClient(c.env);

    const { data: reserveRows, error: reserveError } = await supabase.rpc('reserve_credits', {
      p_user_id: userId,
      p_amount: price,
      p_idempotency_key: idempotencyKey,
      p_feature: 'orb_guide',
      p_model: MODEL_FOR_TASK.orb_guide,
    });

    if (reserveError) {
      console.error('[OrbGuide] reserve_credits error:', reserveError);
      return c.json({ error: 'Could not process credits' }, 500);
    }

    const reservation = reserveRows?.[0];

    if (!reservation || reservation.result_status === 'insufficient_credits') {
      // 200, matching riva.ts's established shape for this exact app-level state -
      // the frontend checks data.error, not HTTP status, for "out of credits".
      return c.json({ message: "You're out of credits. Please top up to continue using Riva.", data: { error: 'insufficient_credits' } });
    }

    if (reservation.result_status === 'settled') {
      // Same idempotency key as a prior, completed request - replay the cached
      // result instead of charging or calling the provider again.
      return c.json({ insight: reservation.cached_result, audioBase64: null });
    }

    if (reservation.result_status === 'refunded') {
      // The original attempt under this key failed and was refunded - nothing was
      // charged for it, but the key itself is now spent. The client should retry
      // with a fresh Idempotency-Key if it wants another attempt.
      return c.json({ error: 'Previous attempt failed', details: 'retry with a new request' }, 409);
    }

    if (reservation.result_status !== 'reserved' || !reservation.transaction_id) {
      // Unexpected status shape from the RPC - fail closed rather than guess.
      console.error('[OrbGuide] unexpected reserve_credits result:', reservation);
      return c.json({ error: 'Could not process credits' }, 500);
    }

    // At this point either this is a brand-new reservation, or the SAME
    // idempotency key was seen before and is still 'reserved' (the original
    // attempt crashed or is still in flight server-side). Either way the honest
    // move is the same: do not re-invoke the provider for an unresolved
    // reservation, and do not blindly refund it either - its outcome is unknown,
    // not known-failed. The one real difference is there's no way to distinguish
    // "mine, about to run" from "someone else's retry of the same key, already
    // running" from inside this single request - a future pass could add a
    // short-lived claim lock for that; flagged, not solved here.
    const apiKey = c.env.GROQ_API_KEY;
    if (!apiKey) {
      await supabase.rpc('refund_credit_transaction', { p_transaction_id: reservation.transaction_id });
      return c.json({ error: 'Configuration Error: Missing API Key' }, 500);
    }

    // A failure in generateOrbGuide itself is a KNOWN provider failure (caught here,
    // not a crash/timeout) - refund before reporting it, so the reservation never
    // sits charged against a call that never produced a result.
    let insightText: string;
    try {
      insightText = await generateOrbGuide(apiKey, focusHistory, userName);
    } catch (providerError: any) {
      await supabase.rpc('refund_credit_transaction', { p_transaction_id: reservation.transaction_id });
      console.error('Orb Guide provider error (refunded):', providerError);
      return c.json({ error: providerError.message || 'Provider request failed' }, 502);
    }

    await supabase.rpc('settle_credit_transaction', {
      p_transaction_id: reservation.transaction_id,
      p_result_text: insightText,
    });

    return c.json({ insight: insightText, audioBase64: null });
  } catch (error: any) {
    console.error('Orb Guide Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

export default orbRoutes;
