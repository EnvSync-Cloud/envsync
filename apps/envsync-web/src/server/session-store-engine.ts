import { RELEASE_LOCK } from "./memory-redis.server";
import type { SessionRedis } from "./session-redis";

export type SessionRow = { value: string; expiresAt: number };

/** The few storage operations the session commands need. SQLite and the unit-test map both speak this. */
export interface SessionKv {
  get(key: string): SessionRow | undefined;
  put(key: string, row: SessionRow): void;
  delete(key: string): boolean;
  entries(): Iterable<[string, SessionRow]>;
}

export type SessionStoreStub = {
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
  send(command: string, args: string[]): Promise<unknown>;
};

export type SessionStoreNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown): SessionStoreStub;
};

const LOCK_SUFFIX = ":lock";

/** The record and its `:lock` key name the same Durable Object. */
export function sessionBaseKey(key: string): string {
  return key.endsWith(LOCK_SUFFIX) ? key.slice(0, -LOCK_SUFFIX.length) : key;
}

/** Which argument of a Redis command is the record or lock key. */
export function commandKey(command: string, args: string[]): string {
  if (command.toUpperCase() === "EVAL") return args[2] ?? "";
  return args[0] ?? "";
}

export function sessionStoreNamespace(value: unknown): SessionStoreNamespace | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { idFromName?: unknown; get?: unknown };
  if (typeof candidate.idFromName !== "function" || typeof candidate.get !== "function") return null;
  return candidate as SessionStoreNamespace;
}

export function memorySessionKv(): SessionKv {
  const rows = new Map<string, SessionRow>();
  return {
    get: (key) => rows.get(key),
    put: (key, row) => rows.set(key, row),
    delete: (key) => rows.delete(key),
    entries: () => rows.entries(),
  };
}

function live(kv: SessionKv, key: string, now: number): SessionRow | null {
  const row = kv.get(key);
  if (!row) return null;
  if (row.expiresAt <= now) {
    kv.delete(key);
    return null;
  }
  return row;
}

export function sessionGet(kv: SessionKv, key: string, now: number): string | null {
  return live(kv, key, now)?.value ?? null;
}

/** Deletes a live row. An expired row is dropped and counts as already gone, matching Redis. */
export function sessionDel(kv: SessionKv, key: string, now: number): number {
  const row = kv.get(key);
  if (!row) return 0;
  kv.delete(key);
  return row.expiresAt <= now ? 0 : 1;
}

function sessionTake(kv: SessionKv, key: string, now: number): string | null {
  const row = live(kv, key, now);
  if (!row) return null;
  kv.delete(key);
  return row.value;
}

function sessionSet(kv: SessionKv, args: string[], now: number): "OK" | null {
  const [key, value] = args;
  if (!key || value === undefined) return null;
  let ttlMs = 0;
  let condition: "XX" | "NX" | undefined;
  for (let i = 2; i < args.length; i++) {
    const flag = args[i]?.toUpperCase();
    if (flag === "EX" || flag === "PX") {
      const amount = Number(args[++i]);
      ttlMs = flag === "PX" ? amount : amount * 1000;
    } else if (flag === "XX" || flag === "NX") {
      condition = flag;
    }
  }
  const current = live(kv, key, now);
  if (condition === "XX" && !current) return null;
  if (condition === "NX" && current) return null;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return null;
  kv.put(key, { value, expiresAt: now + ttlMs });
  return "OK";
}

function sessionEval(kv: SessionKv, args: string[], now: number): number {
  const [script, , lock, mine] = args;
  if (script !== RELEASE_LOCK || !lock) return 0;
  const current = live(kv, lock, now);
  if (current?.value !== mine) return 0;
  kv.delete(lock);
  return 1;
}

export function sessionSend(kv: SessionKv, command: string, args: string[], now: number): unknown {
  const name = command.toUpperCase();
  if (name === "GETDEL") return sessionTake(kv, args[0] ?? "", now);
  if (name === "SET") return sessionSet(kv, args, now);
  if (name === "EVAL") return sessionEval(kv, args, now);
  throw new Error(`Session store cannot run ${command}`);
}

/**
 * Soonest expiry still in the future, after dropping rows that have already expired.
 * The Durable Object sets its single alarm to this time so storage does not keep dead rows.
 */
export function nextSessionAlarm(kv: SessionKv, now: number): number | null {
  const expired: string[] = [];
  let next: number | null = null;
  for (const [key, row] of kv.entries()) {
    if (row.expiresAt <= now) expired.push(key);
    else if (next === null || row.expiresAt < next) next = row.expiresAt;
  }
  for (const key of expired) kv.delete(key);
  return next;
}

/** Routes each key to the object named by its base key, then runs the command there. */
export function sessionRedisForNamespace(namespace: SessionStoreNamespace): SessionRedis {
  const stubFor = (key: string) => namespace.get(namespace.idFromName(sessionBaseKey(key)));
  return {
    async get(key) {
      return stubFor(key).get(key);
    },
    async del(key) {
      return stubFor(key).del(key);
    },
    async send(command, args) {
      return stubFor(commandKey(command, args)).send(command, args);
    },
  };
}
