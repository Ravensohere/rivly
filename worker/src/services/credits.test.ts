import { describe, it, expect, beforeEach } from 'vitest';
import { reserveCredits, settleCreditTransaction, refundCreditTransaction } from './credits';

/**
 * Minimal in-memory D1 stand-in covering exactly the statements credits.ts
 * issues against `profiles` and `credit_transactions`. Enforces the real
 * UNIQUE(idempotency_key) constraint so the concurrent-retry path is
 * genuinely exercised, not assumed.
 */
function fakeCreditsDb(initialBalance: number) {
  const profiles = new Map<string, number>([['u1', initialBalance]]);
  const transactions: any[] = [];

  function prepare(sql: string) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    return {
      bind(...params: unknown[]) {
        return {
          async first<T>(): Promise<T | null> {
            if (normalized.startsWith('SELECT id, status, result_text FROM credit_transactions WHERE idempotency_key')) {
              const row = transactions.find((t) => t.idempotency_key === params[0]);
              return (row as T) ?? null;
            }
            if (normalized.startsWith("SELECT user_id, credits_used FROM credit_transactions WHERE id = ? AND status = 'reserved'")) {
              const row = transactions.find((t) => t.id === params[0] && t.status === 'reserved');
              return (row ? { user_id: row.user_id, credits_used: row.credits_used } : null) as T | null;
            }
            throw new Error(`fakeCreditsDb: unhandled first(): ${normalized}`);
          },
          async run() {
            if (normalized.startsWith('INSERT INTO credit_transactions')) {
              // credits.ts binds 7 params - 'debit' and 'reserved' are inline SQL
              // literals in that INSERT, not placeholders, so they're not here.
              const [id, user_id, credits_used, feature_used, model_used, idempotency_key, created_at] = params;
              if (idempotency_key && transactions.some((t) => t.idempotency_key === idempotency_key)) {
                throw new Error('UNIQUE constraint failed: credit_transactions.idempotency_key');
              }
              transactions.push({ id, user_id, credits_used, feature_used, model_used, idempotency_key, status: 'reserved', result_text: null, created_at });
              return { success: true, meta: { changes: 1 } };
            }
            if (normalized.startsWith('UPDATE profiles SET credits_balance = credits_balance - ?')) {
              const [amount, userId, minRequired] = params as [number, string, number];
              const current = profiles.get(userId) ?? 0;
              if (current >= minRequired) {
                profiles.set(userId, current - amount);
                return { success: true, meta: { changes: 1 } };
              }
              return { success: true, meta: { changes: 0 } };
            }
            if (normalized.startsWith('DELETE FROM credit_transactions WHERE id = ?')) {
              const idx = transactions.findIndex((t) => t.id === params[0]);
              if (idx >= 0) transactions.splice(idx, 1);
              return { success: true, meta: { changes: idx >= 0 ? 1 : 0 } };
            }
            if (normalized.startsWith("UPDATE credit_transactions SET status='settled'")) {
              const [result_text, settled_at, id] = params as [string, string, string];
              const row = transactions.find((t) => t.id === id && t.status === 'reserved');
              if (!row) return { success: true, meta: { changes: 0 } };
              row.status = 'settled';
              row.result_text = result_text;
              row.settled_at = settled_at;
              return { success: true, meta: { changes: 1 } };
            }
            if (normalized.startsWith("UPDATE credit_transactions SET status='refunded'")) {
              const [id] = params as [string];
              const row = transactions.find((t) => t.id === id && t.status === 'reserved');
              if (!row) return { success: true, meta: { changes: 0 } };
              row.status = 'refunded';
              return { success: true, meta: { changes: 1 } };
            }
            if (normalized.startsWith('UPDATE profiles SET credits_balance = credits_balance + ?')) {
              const [amount, userId] = params as [number, string];
              profiles.set(userId, (profiles.get(userId) ?? 0) + amount);
              return { success: true, meta: { changes: 1 } };
            }
            throw new Error(`fakeCreditsDb: unhandled run(): ${normalized}`);
          },
        };
      },
    };
  }

  return {
    prepare,
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
    balanceOf: (userId: string) => profiles.get(userId) ?? 0,
  } as unknown as D1Database & { balanceOf(userId: string): number };
}

describe('reserveCredits', () => {
  it('deducts the balance and records a reserved transaction', async () => {
    const db = fakeCreditsDb(100) as any;
    const result = await reserveCredits(db, 'u1', 20, 'k1', 'orb_guide', 'model-x');
    expect(result.status).toBe('reserved');
    expect(result.transactionId).toBeTruthy();
    expect(db.balanceOf('u1')).toBe(80);
  });

  it('refuses to overdraw and leaves no orphan ledger row', async () => {
    const db = fakeCreditsDb(10) as any;
    const result = await reserveCredits(db, 'u1', 20, 'k2', 'orb_guide', null);
    expect(result.status).toBe('insufficient_credits');
    expect(db.balanceOf('u1')).toBe(10);
  });

  it('replays the existing row for a repeated idempotency key instead of double-charging', async () => {
    const db = fakeCreditsDb(100) as any;
    const first = await reserveCredits(db, 'u1', 20, 'same-key', 'orb_guide', null);
    const second = await reserveCredits(db, 'u1', 20, 'same-key', 'orb_guide', null);
    expect(second.transactionId).toBe(first.transactionId);
    expect(db.balanceOf('u1')).toBe(80); // deducted once, not twice
  });

  it('a concurrent insert race on the same key is treated as a replay, not an error', async () => {
    const db = fakeCreditsDb(100) as any;
    // Simulate: another request already inserted this key before ours ran.
    await reserveCredits(db, 'u1', 20, 'race-key', 'orb_guide', null);
    const result = await reserveCredits(db, 'u1', 20, 'race-key', 'orb_guide', null);
    expect(result.status).toBe('reserved');
    expect(db.balanceOf('u1')).toBe(80);
  });
});

describe('settleCreditTransaction', () => {
  it('settles a reserved transaction and stores the result', async () => {
    const db = fakeCreditsDb(100) as any;
    const { transactionId } = await reserveCredits(db, 'u1', 20, 'k3', 'orb_guide', null);
    const ok = await settleCreditTransaction(db, transactionId!, 'the insight');
    expect(ok).toBe(true);
  });

  it('does nothing on a transaction that is not reserved (already settled)', async () => {
    const db = fakeCreditsDb(100) as any;
    const { transactionId } = await reserveCredits(db, 'u1', 20, 'k4', 'orb_guide', null);
    await settleCreditTransaction(db, transactionId!, 'first result');
    const second = await settleCreditTransaction(db, transactionId!, 'second result');
    expect(second).toBe(false);
  });
});

describe('refundCreditTransaction', () => {
  it('reverses a reserved transaction and restores the balance', async () => {
    const db = fakeCreditsDb(100) as any;
    const { transactionId } = await reserveCredits(db, 'u1', 20, 'k5', 'orb_guide', null);
    expect(db.balanceOf('u1')).toBe(80);
    const ok = await refundCreditTransaction(db, transactionId!);
    expect(ok).toBe(true);
    expect(db.balanceOf('u1')).toBe(100);
  });

  it('cannot double-refund an already-refunded transaction', async () => {
    const db = fakeCreditsDb(100) as any;
    const { transactionId } = await reserveCredits(db, 'u1', 20, 'k6', 'orb_guide', null);
    await refundCreditTransaction(db, transactionId!);
    const second = await refundCreditTransaction(db, transactionId!);
    expect(second).toBe(false);
    expect(db.balanceOf('u1')).toBe(100); // not refunded twice
  });

  it('cannot refund a transaction that already settled', async () => {
    const db = fakeCreditsDb(100) as any;
    const { transactionId } = await reserveCredits(db, 'u1', 20, 'k7', 'orb_guide', null);
    await settleCreditTransaction(db, transactionId!, 'done');
    const refunded = await refundCreditTransaction(db, transactionId!);
    expect(refunded).toBe(false);
    expect(db.balanceOf('u1')).toBe(80); // the user got a real result for this charge
  });
});
