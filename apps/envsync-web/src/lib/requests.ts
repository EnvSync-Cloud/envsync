import type { RequestStatus } from "@/components/ui/marks";

import type { KeyKind, Operation } from "./keys";

/** `before` and `after` are null for a secret, because the API keeps those to itself. */
export type RequestItem = {
  kind: KeyKind;
  key: string;
  operation: Operation;
  before: string | null;
  after: string | null;
};
export type ChangeRequest = {
  id: string;
  kind: "direct" | "promotion" | "certificate";
  projectId: string;
  envId: string;
  /** The environment a promotion copies. */
  fromId: string | null;
  title: string;
  message: string;
  status: RequestStatus;
  by: string;
  at: string;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
  changes: number;
};

/** What an environment holds now: the variables with values, the secrets by name. */
export type LiveKeys = { variables: Record<string, string>; secrets: string[] };

export type ViewedItem = RequestItem & {
  /** It changed in the environment after the request was written. */
  drifted: boolean;
  /** The environment already has this value, so nothing would happen. */
  same: boolean;
};

/**
 * While a request waits, `before` is what is live now and not what was live when it was written. A
 * promotion doesn't say what it replaces at all: it arrives as "change every key".
 */
export function viewItems(items: RequestItem[], promotion: boolean, live: LiveKeys | null): ViewedItem[] {
  return items.map((item) => {
    if (!live) return { ...item, drifted: false, same: false };
    const secret = item.kind === "secrets";
    const now = secret ? null : (live.variables[item.key] ?? null);
    const exists = secret ? live.secrets.includes(item.key) : now !== null;
    if (promotion) {
      const operation = exists ? "UPDATE" : "CREATE";
      return { ...item, operation, before: now, drifted: false, same: exists && !secret && now === item.after };
    }
    const drifted = secret ? exists === (item.operation === "CREATE") : now !== item.before;
    return { ...item, before: now, drifted, same: false };
  });
}

export const isWaiting = ({ status }: Pick<ChangeRequest, "status">) =>
  status === "pending" || status === "applying" || status === "failed";

type Stored = { key: string; value?: string };
export type Holds = Record<KeyKind, Stored[]>;
export type Promotable = { kind: KeyKind; key: string; operation: Operation; clash: boolean };

/** What copying one environment into another would change. A secret may turn out to be the same. */
export function promotionOf(from: Holds, to: Holds): Promotable[] {
  return (["secrets", "variables"] as const).flatMap((kind) => {
    const there = new Map(to[kind].map((item) => [item.key, item]));
    const others = new Set(to[kind === "secrets" ? "variables" : "secrets"].map(({ key }) => key));
    return from[kind]
      .filter(({ key, value }) => value === undefined || there.get(key)?.value !== value)
      .map(({ key }) => ({
        kind,
        key,
        operation: there.has(key) ? ("UPDATE" as const) : ("CREATE" as const),
        clash: others.has(key),
      }));
  });
}
