export interface Rule {
  action: "read" | "run";
  folder: string;
  env: string;
}

export interface Attempt {
  action: Rule["action"];
  path: string;
  env: string;
}

const covers = (folder: string, path: string) =>
  folder === "/" || path === folder || path.startsWith(`${folder}/`);

/** Whether a rule allows an attempt, and why not. Without a rule nothing is allowed. */
export function check(rule: Rule | null, attempt: Attempt): { ok: boolean; why: string } {
  if (!rule) return { ok: false, why: "No rule yet" };
  if (attempt.env !== rule.env) return { ok: false, why: `Not in ${attempt.env}` };
  if (!covers(rule.folder, attempt.path)) return { ok: false, why: "Another folder" };
  if (attempt.action !== rule.action) {
    const why =
      attempt.action === "read"
        ? "It may run with it, not read it"
        : "It may read, not run with it";
    return { ok: false, why };
  }
  return { ok: true, why: "Allowed" };
}
