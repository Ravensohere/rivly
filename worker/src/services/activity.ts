/**
 * Minimal real activity logger, backing the two admin-analytics measurements
 * with no other existing signal (voice/command usage, errors). See
 * worker/migrations_app/0006_activity_events.sql and
 * ACTIVITY_TRACKING_STARTED in config/constants.ts. Best-effort: a logging
 * failure must never break the real feature it's logging.
 */
export async function logActivityEvent(
  db: D1Database,
  userId: string | null,
  eventType: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  try {
    await db
      .prepare('INSERT INTO activity_events (id, user_id, event_type, metadata) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), userId, eventType, metadata ? JSON.stringify(metadata) : null)
      .run();
  } catch (e) {
    console.warn('[Activity] log failed (non-fatal):', e);
  }
}
