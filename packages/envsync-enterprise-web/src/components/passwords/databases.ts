import type { Option } from "@shell/components/ui/pick";
import { count, HOUR } from "@shell/lib/format";

export type Kind = "postgres" | "mysql";
/** The API has no MongoDB for temporary passwords. */
export const kinds: Record<Kind, { name: string; port: string }> = {
  postgres: { name: "PostgreSQL", port: "5432" },
  mysql: { name: "MySQL", port: "3306" },
};

export type Database = {
  id: string;
  name: string;
  kind: Kind;
  host: string;
  port: string;
  database: string;
  admin: string;
  minutes: number;
  ssl: boolean;
  on: boolean;
};

export type Lease = {
  id: string;
  databaseId: string;
  projectId: string;
  who: string | null;
  at: string;
  until: string;
  endedAt: string | null;
};

/** The API gives no password for longer than an hour. */
const LONGEST = 60;
const lengths = [15, 30, 60];
const inWords = (minutes: number) =>
  minutes % 60 === 0 ? count(minutes / 60, "hour") : count(minutes, "minute");

const asOptions = (minutes: number[]): Option[] =>
  minutes.map((value) => ({ value: String(value), label: inWords(value) }));

export const longestOf = ({ minutes }: Pick<Database, "minutes">) => Math.min(minutes, LONGEST);

/** Keeps a limit set outside the dashboard as it is. */
export const limitOptions = (current?: number) =>
  asOptions(!current || lengths.includes(current) ? lengths : [...lengths, current].sort((a, b) => a - b));

export function lengthOptions(database: Pick<Database, "minutes">) {
  const longest = longestOf(database);
  const shorter = lengths.filter((minutes) => minutes <= longest);
  return asOptions(shorter.length ? shorter : [longest]);
}

export const isRunning = ({ endedAt, until }: Lease, now = Date.now()) =>
  !endedAt && new Date(until).getTime() > now;

export function leaseState(lease: Lease, now = Date.now()) {
  if (!isRunning(lease, now)) {
    // The API also marks one as ended when it cleans up after it ran out.
    return lease.endedAt && lease.endedAt < lease.until ? "Ended early" : "Ran out";
  }
  const left = new Date(lease.until).getTime() - now;
  return left > HOUR ? "1 hr left" : `${Math.max(1, Math.round(left / 60_000))} min left`;
}

export type DatabaseForm = {
  kind: string;
  name: string;
  host: string;
  port: string;
  database: string;
  minutes: string;
  ssl: boolean;
  admin: string;
  password: string;
};

/** The API replaces the whole setup at once and never hands the password back. */
export const needsPassword = (form: DatabaseForm, current: Database) =>
  form.host.trim().toLowerCase() !== current.host ||
  form.port !== current.port ||
  form.database.trim() !== current.database ||
  form.minutes !== String(current.minutes) ||
  form.ssl !== current.ssl ||
  form.admin.trim() !== current.admin;
