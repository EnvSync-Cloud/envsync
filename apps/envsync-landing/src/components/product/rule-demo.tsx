import { useState } from "react";

import { button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { type Attempt, check, type Rule } from "@/lib/agent-rule";
import { cx } from "@/lib/cx";

const ATTEMPTS: (Attempt & { text: string })[] = [
  {
    action: "read",
    path: "/reports/DATABASE_URL",
    env: "Staging",
    text: "Read /reports/DATABASE_URL in Staging",
  },
  {
    action: "run",
    path: "/reports/MAILER_TOKEN",
    env: "Staging",
    text: "Run with /reports/MAILER_TOKEN in Staging",
  },
  {
    action: "read",
    path: "/billing/STRIPE_KEY",
    env: "Staging",
    text: "Read /billing/STRIPE_KEY in Staging",
  },
  {
    action: "run",
    path: "/reports/DATABASE_URL",
    env: "Production",
    text: "Run with /reports/DATABASE_URL in Production",
  },
];

type Options = readonly (readonly [value: string, name: string])[];
const ACTIONS: Options = [
  ["read", "read"],
  ["run", "run with"],
];
const FOLDERS: Options = [
  ["/reports", "/reports"],
  ["/billing", "/billing"],
  ["/", "every folder"],
];
const ENVS: Options = [
  ["Staging", "Staging"],
  ["Production", "Production"],
];

function Pick({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: Options;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <span className="items-center inline-flex relative">
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="appearance-none min-h-11 py-0 pr-8 pl-3 border border-edge rounded-control bg-surface text-ink font-sans font-medium text-[17px]/[1] cursor-pointer hover:border-mark"
      >
        {options.map(([id, name]) => (
          <option key={id} value={id} className="bg-surface text-ink">
            {name}
          </option>
        ))}
      </select>
      <Icon
        name="Pick"
        strokeWidth={1.8}
        className="w-[17px] h-4.5 text-mark pointer-events-none absolute right-[7px]"
      />
    </span>
  );
}

export function RuleDemo() {
  const [on, setOn] = useState(true);
  const [rule, setRule] = useState<Rule>({ action: "run", folder: "/reports", env: "Staging" });
  const results = ATTEMPTS.map((attempt) => ({ ...attempt, ...check(on ? rule : null, attempt) }));
  const pick = { disabled: !on };

  return (
    <div>
      <p
        className={cx(
          "items-center gap-2 font-display font-medium text-[20px]/[1.5] tracking-[-0.018em] flex-wrap transition-opacity duration-250 ease-[ease] flex data-off:opacity-45",
          !on && "opacity-45",
        )}
      >
        <b className="font-medium text-accent-ink">report-writer</b> may{" "}
        <Pick
          {...pick}
          label="What it may do"
          value={rule.action}
          options={ACTIONS}
          onChange={(action) => setRule({ ...rule, action: action as Rule["action"] })}
        />{" "}
        <Pick
          {...pick}
          label="Which folder"
          value={rule.folder}
          options={FOLDERS}
          onChange={(folder) => setRule({ ...rule, folder })}
        />{" "}
        in{" "}
        <Pick
          {...pick}
          label="Which environment"
          value={rule.env}
          options={ENVS}
          onChange={(env) => setRule({ ...rule, env })}
        />
      </p>
      <ul
        aria-label="What it tries"
        className="mx-0 mt-5 mb-4 py-1 px-4 border border-draw rounded-card bg-surface list-none max-md:py-1 max-md:px-4"
      >
        {results.map(({ text, ok, why }) => (
          <li
            key={text}
            className="items-center gap-y-0 gap-x-3 grid-cols-[20px_minmax(0,1fr)_auto] min-h-13.5 text-[16px] grid max-md:py-3 max-md:px-0 not-first:border-t not-first:border-t-draw"
          >
            <Icon
              name={ok ? "Check" : "Close"}
              className={`size-[19px] ${ok ? "text-accent-ink" : "text-danger"}`}
            />
            <span className="wrap-anywhere">{text}</span>
            <b
              className={`text-right text-[15px] font-normal max-md:col-start-2 max-md:text-left ${ok ? "text-accent-ink" : "text-muted"}`}
            >
              {why}
            </b>
          </li>
        ))}
      </ul>
      <button type="button" className={button("surface")} onClick={() => setOn(!on)}>
        {on ? "Take the rule away" : "Put the rule back"}
      </button>
      <p className="sr-only" role="status">
        {results.filter(({ ok }) => ok).length} of {ATTEMPTS.length} allowed
      </p>
    </div>
  );
}
