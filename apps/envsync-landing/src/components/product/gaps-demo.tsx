import { useState } from "react";

import { Icon } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { announce } from "@/lib/announce";

const ENVS = ["Development", "Staging", "Production"];
const PRODUCTION = 2;

type State = "same" | "own" | "missing" | "asked";
const WORDS: Record<State, string> = {
  same: "Same",
  own: "Its own value",
  missing: "Missing",
  asked: "Waiting for a yes",
};
const COLORS: Partial<Record<State, string>> = { own: "text-ink", asked: "text-warn" };

const KEYS: { key: string; states: State[] }[] = [
  { key: "DATABASE_URL", states: ["own", "own", "own"] },
  { key: "STRIPE_KEY", states: ["same", "same", "own"] },
  { key: "SEARCH_URL", states: ["same", "same", "missing"] },
  { key: "MAILER_TOKEN", states: ["same", "same", "same"] },
  { key: "FLAG_CHECKOUT", states: ["same", "missing", "missing"] },
];

export function GapsDemo() {
  const [keys, setKeys] = useState(KEYS);
  const [onlyGaps, setOnlyGaps] = useState(false);
  const all = keys.flatMap(({ states }) => states);
  const gaps = all.filter((state) => state === "missing").length;
  const shown = onlyGaps
    ? keys.filter(({ states }) => states.includes("missing") || states.includes("asked"))
    : keys;

  const fill = (key: string, env: number) => {
    // A protected environment never changes at once. The press asks for it.
    const state: State = env === PRODUCTION ? "asked" : "same";
    setKeys(
      keys.map((row) => (row.key === key ? { ...row, states: row.states.with(env, state) } : row)),
    );
    announce(
      state === "asked"
        ? `${key} is waiting for someone to approve it in Production.`
        : `${key} added to ${ENVS[env]}.`,
    );
  };

  let sum = "No gaps";
  if (gaps) sum = `${gaps} ${gaps === 1 ? "gap" : "gaps"} to fill`;
  else if (all.includes("asked")) sum = "No gaps left, once it’s approved";

  const cell =
    "h-12 border-t border-t-draw wrap-anywhere max-md:block max-md:h-auto max-md:w-auto! max-md:border-0";
  return (
    <div className="px-5 pt-2 pb-3 border border-draw rounded-card bg-surface max-md:px-4 max-md:pt-1 max-md:pb-3">
      <div className="justify-between items-center gap-y-0 gap-x-5 flex-wrap min-h-14 flex">
        <p role="status" className="font-display font-medium text-[20px]/[1.3] tracking-[-0.018em]">
          {sum}
        </p>
        <Switch label="Only what’s missing" checked={onlyGaps} onChange={setOnlyGaps} />
      </div>
      <table className="border-collapse table-fixed w-full text-[15px]">
        <thead className="max-md:hidden">
          <tr>
            {["Key", ...ENVS].map((name) => (
              <th
                key={name}
                scope="col"
                className="h-auto border-t border-t-draw py-2 text-left font-normal text-muted first:w-[31%]"
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map(({ key, states }) => (
            <tr
              key={key}
              className="max-md:gap-y-0 max-md:gap-x-3 max-md:py-3 max-md:px-0 max-md:border-t max-md:border-t-draw max-md:grid-cols-3 max-md:grid"
            >
              <th
                scope="row"
                className={`${cell} text-left font-normal max-md:col-span-full max-md:mb-1`}
              >
                <code className="text-[14px]">{key}</code>
              </th>
              {states.map((state, env) => (
                <td
                  key={ENVS[env]}
                  data-env={ENVS[env]}
                  className={`${cell} max-md:text-[14px] max-md:before:block max-md:before:text-[13px] max-md:before:text-muted max-md:before:content-[attr(data-env)] ${COLORS[state] ?? "text-muted"}`}
                >
                  {state === "missing" ? (
                    <button
                      type="button"
                      onClick={() => fill(key, env)}
                      aria-label={`Add ${key} to ${ENVS[env]}`}
                      className="-ml-2 inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-control bg-danger/9 pr-3 pl-2 text-[15px] font-medium text-danger max-md:mx-0 max-md:mt-1 pointer-coarse:min-h-11"
                    >
                      <Icon name="Plus" className="size-4" /> Add
                    </button>
                  ) : (
                    WORDS[state]
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!shown.length && <p className="py-6 text-muted">Every key is where it should be.</p>}
      {keys !== KEYS && (
        <button
          type="button"
          className="min-h-11 py-0 px-1 text-ink underline decoration-line-strong underline-offset-4 cursor-pointer text-[15px] font-medium mt-2"
          onClick={() => setKeys(KEYS)}
        >
          Start over
        </button>
      )}
    </div>
  );
}
