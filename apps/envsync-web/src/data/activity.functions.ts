import { createServerFn } from "@tanstack/react-start";

import { type Subject, subjectOf } from "@/components/activity/describe";
import { api } from "@/server/api.server";
import { checkChain, type LogRow } from "@/server/log-chain.server";

const PAGE = 60;
/** The most the API sends at once, and the most lines one press reads. */
const FULL_PAGE = 100;
const MOST = 10_000;

type Query = Parameters<typeof api.auditLogs.getAuditLogs>;
export type ActivityFilters = {
  q?: string;
  person?: string;
  about?: NonNullable<Query[3]>;
  time?: NonNullable<Query[4]>;
};

export type Entry = { id: string; at: string; by: string; action: string; subject: Subject };

async function readPage({ q, person, about, time }: ActivityFilters, page: number, size: number) {
  const query = q?.trim().slice(0, 200) || undefined;
  const answer = await api.auditLogs.getAuditLogs(String(page), String(size), person, about, time, query);
  // The types leave out the two hashes, which the API does send.
  return { rows: answer.auditLogs as LogRow[], more: page < answer.totalPages };
}

/** Every page in turn. Reading one adds a line itself, which pushes the last row onto the next page. */
async function readAll(filters: ActivityFilters) {
  const rows = new Map<string, LogRow>();
  for (let page = 1; rows.size < MOST; page++) {
    const next = await readPage(filters, page, FULL_PAGE);
    for (const row of next.rows) rows.set(row.id, row);
    if (!next.more) return { rows: [...rows.values()], more: false };
  }
  return { rows: [...rows.values()].slice(0, MOST), more: true };
}

function readDetails(text: string) {
  try {
    return (JSON.parse(text) ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Without the raw details, which can hold more than the page shows. */
const entryOf = (row: LogRow): Entry => ({
  id: row.id,
  at: row.created_at,
  by: row.user_id,
  action: row.action,
  subject: subjectOf(readDetails(row.details), row.message),
});

export const loadActivity = createServerFn({ method: "POST" })
  .validator((data: ActivityFilters & { page: number }) => data)
  .handler(async ({ data: { page, ...filters } }) => {
    const { rows, more } = await readPage(filters, page, PAGE);
    return { items: rows.map(entryOf), more };
  });

export const exportActivity = createServerFn({ method: "POST" })
  .validator((filters: ActivityFilters) => filters)
  .handler(async ({ data }) => {
    const { rows, more } = await readAll(data);
    return { entries: rows.map(entryOf), more };
  });

export const checkLog = createServerFn({ method: "POST" }).handler(async () => {
  const { rows, more } = await readAll({});
  return { lines: rows.length, more, ...checkChain(rows) };
});
