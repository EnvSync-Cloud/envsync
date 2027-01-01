import { DurableObject, type DurableObjectState, type SqlStorage } from "cloudflare:workers";

import {
  nextSessionAlarm,
  sessionDel,
  sessionGet,
  sessionSend,
  type SessionKv,
  type SessionRow,
} from "./session-store-engine";

function sqliteKv(sql: SqlStorage): SessionKv {
  return {
    get(key) {
      const row = sql
        .exec<{ value: string; expires_at: number }>(
          `SELECT value, expires_at FROM records WHERE "key" = ?`,
          key,
        )
        .toArray()[0];
      if (!row) return undefined;
      return { value: row.value, expiresAt: row.expires_at };
    },
    put(key, row: SessionRow) {
      sql.exec(
        `INSERT INTO records ("key", value, expires_at) VALUES (?, ?, ?)
         ON CONFLICT("key") DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
        key,
        row.value,
        row.expiresAt,
      );
    },
    delete(key) {
      return sql.exec(`DELETE FROM records WHERE "key" = ?`, key).rowsWritten > 0;
    },
    entries() {
      return sql
        .exec<{ key: string; value: string; expires_at: number }>(`SELECT "key", value, expires_at FROM records`)
        .toArray()
        .map((row) => [row.key, { value: row.value, expiresAt: row.expires_at }] as [string, SessionRow]);
    },
  };
}

/**
 * One strongly consistent session record. The Worker routes a key and its `:lock`
 * suffix to the same object id, so refresh and sign-out cannot race across isolates.
 */
export class SessionStoreDO extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS records (
          "key" TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        )`,
      );
    });
  }

  async get(key: string): Promise<string | null> {
    return this.#done((kv, now) => sessionGet(kv, key, now));
  }

  async del(key: string): Promise<number> {
    return this.#done((kv, now) => sessionDel(kv, key, now));
  }

  async send(command: string, args: string[]): Promise<unknown> {
    return this.#done((kv, now) => sessionSend(kv, command, args, now));
  }

  /** Drops expired rows and arms the next expiry. Safe to run more than once. */
  async alarm(): Promise<void> {
    const now = Date.now();
    await this.#applyAlarm(nextSessionAlarm(this.#rows(), now));
  }

  #rows(): SessionKv {
    return sqliteKv(this.ctx.storage.sql);
  }

  async #done<T>(run: (kv: SessionKv, now: number) => T): Promise<T> {
    const now = Date.now();
    const kv = this.#rows();
    const value = run(kv, now);
    await this.#applyAlarm(nextSessionAlarm(kv, now));
    return value;
  }

  async #applyAlarm(next: number | null): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (next == null) {
      if (current != null) await this.ctx.storage.deleteAlarm();
      return;
    }
    if (current !== next) await this.ctx.storage.setAlarm(next);
  }
}
