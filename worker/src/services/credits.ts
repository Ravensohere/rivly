/**
 * credits.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * D1-native credit ledger. Replaces reserve_credits/settle_credit_transaction/
 * refund_credit_transaction (supabase/migrations/20261203000000_atomic_credit_ledger.sql),
 * which were Postgres plpgsql functions - D1/SQLite has no stored procedures
 * and no interactive transactions, so this is plain application code using
 * single atomic statements and D1's batch() API, the same adaptation Better
 * Auth itself documents for D1 (its own release notes: "D1 does not support
 * interactive transactions - uses batch() for atomicity instead").
 *
 * Ordering choice for reserveCredits: the ledger row is inserted BEFORE the
 * balance is deducted, not after. If the Worker crashes between the two
 * statements, the failure mode is an orphan 'reserved' row with NO matching
 * deduction - recoverable, and never the dangerous direction (a user charged
 * with no ledger record of it). The insufficient-balance path deletes that
 * row immediately rather than leave it for an idempotency retry to latch onto.
 */

export type LedgerStatus = 'reserved' | 'settled' | 'refunded';

export interface ReserveResult {
  status: LedgerStatus | 'insufficient_credits';
  transactionId: string | null;
  cachedResult: string | null;
}

interface TransactionRow {
  id: string;
  status: LedgerStatus;
  result_text: string | null;
}

export async function reserveCredits(
  db: D1Database,
  userId: string,
  amount: number,
  idempotencyKey: string | null,
  feature: string,
  model: string | null
): Promise<ReserveResult> {
  if (idempotencyKey) {
    const existing = await findByIdempotencyKey(db, idempotencyKey);
    if (existing) return toReserveResult(existing);
  }

  const transactionId = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await db
      .prepare(
        `INSERT INTO credit_transactions (id, user_id, transaction_type, credits_used, feature_used, model_used, idempotency_key, status, created_at)
         VALUES (?, ?, 'debit', ?, ?, ?, ?, 'reserved', ?)`
      )
      .bind(transactionId, userId, amount, feature, model, idempotencyKey, now)
      .run();
  } catch (error) {
    // UNIQUE constraint on idempotency_key: a concurrent request with the
    // same key won the race and inserted first. Its result is authoritative.
    if (idempotencyKey) {
      const existing = await findByIdempotencyKey(db, idempotencyKey);
      if (existing) return toReserveResult(existing);
    }
    throw error;
  }

  const update = await db
    .prepare('UPDATE profiles SET credits_balance = credits_balance - ? WHERE user_id = ? AND credits_balance >= ?')
    .bind(amount, userId, amount)
    .run();

  if (!update.meta.changes) {
    await db.prepare('DELETE FROM credit_transactions WHERE id = ?').bind(transactionId).run();
    return { status: 'insufficient_credits', transactionId: null, cachedResult: null };
  }

  return { status: 'reserved', transactionId, cachedResult: null };
}

export async function settleCreditTransaction(
  db: D1Database,
  transactionId: string,
  resultText: string
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE credit_transactions SET status='settled', result_text=?, settled_at=? WHERE id=? AND status='reserved'`)
    .bind(resultText, new Date().toISOString(), transactionId)
    .run();
  return !!result.meta.changes;
}

export async function refundCreditTransaction(db: D1Database, transactionId: string): Promise<boolean> {
  const txn = await db
    .prepare(`SELECT user_id, credits_used FROM credit_transactions WHERE id = ? AND status = 'reserved'`)
    .bind(transactionId)
    .first<{ user_id: string; credits_used: number }>();
  if (!txn) return false;

  await db.batch([
    db.prepare(`UPDATE credit_transactions SET status='refunded' WHERE id=? AND status='reserved'`).bind(transactionId),
    db.prepare('UPDATE profiles SET credits_balance = credits_balance + ? WHERE user_id = ?').bind(
      txn.credits_used,
      txn.user_id
    ),
  ]);
  return true;
}

async function findByIdempotencyKey(db: D1Database, key: string): Promise<TransactionRow | null> {
  return db
    .prepare('SELECT id, status, result_text FROM credit_transactions WHERE idempotency_key = ?')
    .bind(key)
    .first<TransactionRow>();
}

function toReserveResult(row: TransactionRow): ReserveResult {
  return { status: row.status, transactionId: row.id, cachedResult: row.result_text };
}
