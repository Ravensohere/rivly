/**
 * Minimal in-memory stand-in for the two tables device-pairing routes use
 * (desktop_devices, device_pairings), implementing D1's .prepare().bind().first()/
 * .run()/.all() shape by parsing just the handful of query shapes those routes
 * actually issue. Not a SQL engine - node:sqlite exists (Node 24+) but this
 * project's Vite/Vitest version doesn't resolve it (its builtin-module allowlist
 * predates that API), so this hand-rolled store is the pragmatic alternative. What
 * it DOES genuinely prove: a conditional UPDATE's WHERE clause is evaluated
 * against the row state at call time and affects exactly the rows that still
 * match, which is the actual property the route code's atomicity depends on -
 * not D1/SQLite's own storage engine or replication behavior.
 */
type Row = Record<string, unknown>;

export function createFakeD1(_schemaSql?: string) {
  const devices: Row[] = [];
  const pairings: Row[] = [];

  function table(name: string): Row[] {
    if (name === 'desktop_devices') return devices;
    if (name === 'device_pairings') return pairings;
    throw new Error(`fakeD1: unknown table ${name}`);
  }

  return {
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      return {
        bind(...params: unknown[]) {
          return {
            async first<T>(): Promise<T | null> {
              const row = runQuery(normalized, params)[0];
              return (row as T) ?? null;
            },
            async run() {
              const changes = runWrite(normalized, params);
              return { success: true, meta: { changes, last_row_id: 0 } };
            },
            async all<T>() {
              return { results: runQuery(normalized, params) as T[], success: true, meta: {} };
            },
          };
        },
      };
    },
    _tables: { devices, pairings },
  };

  function runWrite(sql: string, params: unknown[]): number {
    if (sql.startsWith('INSERT INTO desktop_devices')) {
      const base = { id: params[0], secret_hash: params[1], label: null as unknown, user_id: null as unknown, revoked_at: null };
      if (sql.includes('user_id')) base.user_id = params[2] ?? null;
      else if (sql.includes('label')) base.label = params[2] ?? null;
      devices.push(base);
      return 1;
    }
    if (sql.startsWith('INSERT INTO device_pairings')) {
      pairings.push({
        id: params[0], device_id: params[1], code_hash: params[2], poll_token_hash: params[3],
        status: params[4], expires_at: params[5], approved_by_user_id: null,
      });
      return 1;
    }
    if (sql.includes("UPDATE device_pairings SET status = 'approved'")) {
      const [userId, codeHash, nowIso] = params as [string, string, string];
      let changes = 0;
      for (const row of pairings) {
        if (row.code_hash === codeHash && row.status === 'pending' && (row.expires_at as string) > nowIso) {
          row.status = 'approved';
          row.approved_by_user_id = userId;
          changes++;
        }
      }
      return changes;
    }
    if (sql.startsWith('UPDATE desktop_devices SET user_id = ? WHERE id = ? AND user_id IS NULL')) {
      const [userId, deviceId] = params as [string, string];
      let changes = 0;
      for (const row of devices) {
        if (row.id === deviceId && row.user_id === null) {
          row.user_id = userId;
          changes++;
        }
      }
      return changes;
    }
    if (sql.includes('SET revoked_at = ')) {
      const [deviceId, userId] = params as [string, string];
      let changes = 0;
      for (const row of devices) {
        if (row.id === deviceId && row.user_id === userId && row.revoked_at === null) {
          row.revoked_at = new Date().toISOString();
          changes++;
        }
      }
      return changes;
    }
    throw new Error(`fakeD1: unhandled write: ${sql}`);
  }

  function runQuery(sql: string, params: unknown[]): Row[] {
    if (sql.startsWith('SELECT user_id FROM desktop_devices WHERE id = ?')) {
      return devices.filter((d) => d.id === params[0]);
    }
    if (sql.startsWith('SELECT revoked_at FROM desktop_devices WHERE id = ?')) {
      return devices.filter((d) => d.id === params[0]);
    }
    if (sql.startsWith('SELECT id FROM desktop_devices WHERE id = ?')) {
      return devices.filter((d) => d.id === params[0]);
    }
    if (sql.startsWith('SELECT secret_hash, revoked_at FROM desktop_devices WHERE id = ?')) {
      return devices.filter((d) => d.id === params[0]);
    }
    if (sql.startsWith('SELECT secret_hash, revoked_at, user_id FROM desktop_devices WHERE id = ?')) {
      return devices.filter((d) => d.id === params[0]);
    }
    if (sql.startsWith('SELECT status, expires_at FROM device_pairings WHERE poll_token_hash = ?')) {
      return pairings.filter((p) => p.poll_token_hash === params[0]);
    }
    if (sql.startsWith('SELECT device_id FROM device_pairings WHERE code_hash = ?')) {
      return pairings.filter((p) => p.code_hash === params[0]);
    }
    if (sql.startsWith('SELECT status, expires_at FROM device_pairings WHERE code_hash = ?')) {
      return pairings.filter((p) => p.code_hash === params[0]);
    }
    if (sql.startsWith('SELECT id, label FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL')) {
      return devices.filter((d) => d.user_id === params[0] && d.revoked_at === null);
    }
    throw new Error(`fakeD1: unhandled query: ${sql}`);
  }
}

export const DEVICE_PAIRING_SCHEMA = ''; // unused by the in-memory store; kept so callers don't need to change
