-- Atomic credit reserve/settle/refund ledger.
--
-- Fixes a real pre-existing race in deduct_credits(): it does a separate
-- SELECT then a conditional UPDATE, so two concurrent calls at e.g.
-- balance=10, amount=10 can both read 10 and both pass the
-- "current_balance >= amount" check before either UPDATE commits. The
-- second UPDATE still applies (credits_balance - amount is relative, so
-- Postgres's row lock serializes the arithmetic correctly) but both calls
-- return TRUE even though only one was actually affordable - the balance
-- goes negative and the caller has no way to know the second charge
-- shouldn't have happened.
--
-- This replaces "check, then unconditionally deduct" with a single atomic
-- UPDATE ... WHERE balance >= amount, and adds an idempotency-keyed ledger
-- so a retried request (lost response, client retry, etc) is recognized
-- instead of charged twice.
--
-- CORRECTED 2026-12-03 after a live-apply attempt against production found
-- credit_transactions does not actually exist there (42P01) - the migration
-- that was supposed to create it (20260409_master_doc_tables.sql) was
-- apparently never applied to this project, same drift pattern discovered
-- in worker/migrations' D1 schema this same session. Also discovered at the
-- same time: profiles.riva_memory is missing in production too, even though
-- credits_balance/subscription_tier/last_credit_reset (same source ALTER
-- statement, worker/supabase_migrations.sql) are present - cause unclear,
-- fixed pragmatically rather than investigated further. Both are created
-- here, idempotently, instead of assuming prior migration files ran.

CREATE TABLE IF NOT EXISTS credit_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  transaction_type TEXT,
  credits_used FLOAT,
  cost_inr FLOAT,
  feature_used TEXT,
  model_used TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_credit_transactions_user ON credit_transactions(user_id);

ALTER TABLE credit_transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "user_own_credits" ON credit_transactions;
CREATE POLICY "user_own_credits" ON credit_transactions FOR ALL USING (auth.uid() = user_id);

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS riva_memory JSONB DEFAULT '{}'::jsonb;

ALTER TABLE credit_transactions
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'reserved',
  ADD COLUMN IF NOT EXISTS result_text TEXT,
  ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;

ALTER TABLE credit_transactions
  DROP CONSTRAINT IF EXISTS credit_transactions_status_check;
ALTER TABLE credit_transactions
  ADD CONSTRAINT credit_transactions_status_check
  CHECK (status IN ('reserved', 'settled', 'refunded'));

-- One idempotency key is one logical request, ever - this is what makes a
-- retry recognizable instead of a fresh charge.
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_transactions_idempotency_key
  ON credit_transactions(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- reserve_credits: atomically checks the balance and decrements it in one
-- statement (UPDATE ... WHERE credits_balance >= p_amount), so a concurrent
-- caller that would overdraw the account gets 0 rows affected instead of a
-- stale read. Then records the reservation under the given idempotency key.
--
-- A retry with the same key never re-decrements the balance: the unique
-- index makes the INSERT conflict, and the function returns the existing
-- row's current status instead. The caller (the Worker route) is
-- responsible for deciding what to do with 'reserved' (still unresolved -
-- do not re-invoke the provider, outcome is unknown) vs 'settled' (replay
-- the cached result_text) vs 'refunded' (the original attempt failed; safe
-- to let the caller try again with a NEW idempotency key).
CREATE OR REPLACE FUNCTION reserve_credits(
  p_user_id UUID,
  p_amount INTEGER,
  p_idempotency_key TEXT,
  p_feature TEXT,
  p_model TEXT DEFAULT NULL
)
RETURNS TABLE(result_status TEXT, transaction_id UUID, cached_result TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing credit_transactions%ROWTYPE;
  new_balance INTEGER;
  new_id UUID;
BEGIN
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO existing FROM credit_transactions WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN QUERY SELECT existing.status, existing.id, existing.result_text;
      RETURN;
    END IF;
  END IF;

  UPDATE profiles
  SET credits_balance = credits_balance - p_amount
  WHERE user_id = p_user_id AND credits_balance >= p_amount
  RETURNING credits_balance INTO new_balance;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'insufficient_credits'::TEXT, NULL::UUID, NULL::TEXT;
    RETURN;
  END IF;

  INSERT INTO credit_transactions (user_id, transaction_type, credits_used, feature_used, model_used, idempotency_key, status)
  VALUES (p_user_id, 'debit', p_amount, p_feature, p_model, p_idempotency_key, 'reserved')
  RETURNING id INTO new_id;

  RETURN QUERY SELECT 'reserved'::TEXT, new_id, NULL::TEXT;
END;
$$;

-- settle_credit_transaction: marks a reservation as completed and caches
-- the result for idempotent replay. Only transitions a row that is still
-- 'reserved' - calling this twice for the same transaction (e.g. a crashed
-- request that actually succeeded server-side, retried by the client) is
-- safe: the second call finds status already 'settled' and does nothing.
CREATE OR REPLACE FUNCTION settle_credit_transaction(
  p_transaction_id UUID,
  p_result_text TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE credit_transactions
  SET status = 'settled', result_text = p_result_text, settled_at = NOW()
  WHERE id = p_transaction_id AND status = 'reserved';
  RETURN FOUND;
END;
$$;

-- refund_credit_transaction: reverses a reservation and credits the balance
-- back, but only from 'reserved' state - cannot double-refund an already-
-- refunded transaction, and cannot refund one that already settled (the
-- user got a real result for that charge). Call this only on a KNOWN
-- provider failure (a caught error response), never on a timeout or crash
-- where the outcome is genuinely unknown - an unresolved 'reserved' row is
-- the honest state for that case, not an automatic refund.
CREATE OR REPLACE FUNCTION refund_credit_transaction(
  p_transaction_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  txn credit_transactions%ROWTYPE;
BEGIN
  UPDATE credit_transactions
  SET status = 'refunded'
  WHERE id = p_transaction_id AND status = 'reserved'
  RETURNING * INTO txn;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  UPDATE profiles
  SET credits_balance = credits_balance + txn.credits_used
  WHERE user_id = txn.user_id;

  RETURN TRUE;
END;
$$;
