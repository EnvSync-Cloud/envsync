export type TokenScope = { env: string | null; path: string };
/** One value, as the API keeps it. Rotating leaves the old one in place and adds a new one. */
export type TokenRecord = {
  id: string;
  name: string;
  write: boolean;
  scopes: TokenScope[];
  replaces: string | null;
  graceUntil: string | null;
  expiresAt: string;
  lastUsed: string | null;
  createdAt: string;
};

export type Token = Pick<TokenRecord, "id" | "name" | "write" | "scopes" | "expiresAt" | "lastUsed"> & {
  state: "active" | "rotating" | "expired";
  /** Until when the value from before the last rotation still works. */
  overlapUntil: string | null;
  /** The values from before, which go away with the token. */
  older: string[];
};

const later = (a: string | null, b: string | null) => (!a || (b && Date.parse(b) > Date.parse(a)) ? b : a);

/** One row for a token, no matter how often it was rotated. */
export function foldTokens(records: readonly TokenRecord[], now = Date.now()): Token[] {
  const byId = new Map(records.map((one) => [one.id, one]));
  const replaced = new Set(records.map((one) => one.replaces));
  const alive = (at: string | null) => at !== null && Date.parse(at) > now;
  return records
    .filter((one) => !replaced.has(one.id))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((newest) => {
      const older: TokenRecord[] = [];
      for (let id = newest.replaces; id; ) {
        const record = byId.get(id);
        if (!record) break;
        older.push(record);
        id = record.replaces;
      }
      const { id, name, write, scopes } = newest;
      // Its replacement was deleted, so this value has only its last hours left.
      const ending = newest.graceUntil;
      const expiresAt = ending && Date.parse(ending) < Date.parse(newest.expiresAt) ? ending : newest.expiresAt;
      const overlapUntil = [newest, ...older].map((one) => one.graceUntil).find(alive) ?? null;
      const state = !alive(expiresAt) ? "expired" : overlapUntil ? "rotating" : "active";
      return {
        id,
        name,
        write,
        scopes,
        expiresAt,
        lastUsed: older.reduce((at, one) => later(at, one.lastUsed), newest.lastUsed),
        state,
        overlapUntil: state === "rotating" ? overlapUntil : null,
        older: older.map((one) => one.id),
      };
    });
}
