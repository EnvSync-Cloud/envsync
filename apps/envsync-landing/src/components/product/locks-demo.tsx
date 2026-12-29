import { useState } from "react";

import { Icon } from "@/components/ui/icon";
import { ringPath } from "@/components/drawings/rings";
import { Switch } from "@/components/ui/switch";
import { Pills } from "@/components/ui/tabs";
import { flag } from "@/lib/cx";

type Attacker = "today" | "quantum";

interface Lock {
  name: string;
  how: string;
  holds: boolean;
  why: string;
  twice?: boolean;
}

/** From the outside in, judged each on its own. */
function locksAgainst(attacker: Attacker, postQuantum: boolean): Lock[] {
  const quantum = attacker === "quantum";
  return [
    {
      name: "Outer lock",
      how: "AES-256-GCM",
      holds: true,
      why: quantum
        ? "Holds. A quantum computer only speeds up guessing, and 256 bits leave plenty of room."
        : "Holds. There’s no known way in without the key.",
    },
    postQuantum
      ? {
          name: "Middle lock",
          how: "X-Wing: ML-KEM-768 with X25519",
          holds: true,
          twice: true,
          why: quantum
            ? "Holds. X25519 falls, ML-KEM-768 doesn’t, and one of the two is enough."
            : "Holds, twice over.",
        }
      : {
          name: "Middle lock",
          how: "Elliptic curve P-384",
          holds: !quantum,
          why: quantum
            ? "Opens. This is the kind of math a quantum computer is good at."
            : "Holds. It’s strong against every computer we have now.",
        },
    {
      name: "Inner lock",
      how: "RSA-3072",
      holds: !quantum,
      why: quantum
        ? "Opens on its own, but it’s behind the other two."
        : "Holds. Each project has its own key pair.",
    },
  ];
}

const HOW_MANY = ["none", "one", "two", "all three"];

export function LocksDemo() {
  const [attacker, setAttacker] = useState<Attacker>("today");
  const [postQuantum, setPostQuantum] = useState(true);
  const locks = locksAgainst(attacker, postQuantum);
  const holding = locks.filter(({ holds }) => holds).length;

  return (
    <div>
      <div className="justify-between items-center gap-y-3 gap-x-6 flex-wrap flex">
        <Pills
          label="Who has a copy of the database"
          value={attacker}
          onChange={setAttacker}
          options={[
            ["today", "An attacker today"],
            ["quantum", "With a quantum computer"],
          ]}
        />
        <Switch label="Post-quantum" checked={postQuantum} onChange={setPostQuantum} />
      </div>
      <div className="gap-8 mt-4 grid-cols-[400px_minmax(0,1fr)] items-center grid max-xl:gap-5 max-xl:grid-cols-[300px_minmax(0,1fr)] max-[861px]:grid-cols-1">
        <div className="locks-rings py-2 px-6 relative max-xl:p-0 max-[861px]:w-60 max-[861px]:my-0 max-[861px]:mx-auto">
          <svg viewBox="0 0 200 200" aria-hidden="true">
            {[88, 65, 42].map((radius, at) => (
              <path
                key={radius}
                d={ringPath(radius)}
                data-holds={flag(locks[at].holds)}
                data-twice={flag(locks[at].twice)}
              />
            ))}
            <rect x="82" y="86" width="36" height="28" rx="10" />
            <path
              className="locks-key"
              d="M7 5a3.2 3.2 0 1 0 0 .01M10.2 5H16M13.5 5v2.6M16 5v2"
              transform="translate(88 94) scale(1.2)"
            />
          </svg>
          <p className="mt-2 text-center text-muted text-[15px]">Your secret</p>
        </div>
        <div className="px-6 pt-5 pb-4 border border-draw rounded-card bg-surface max-md:px-4 max-md:pt-4 max-md:pb-3">
          <p
            className="min-h-15 font-display font-medium text-[23px]/[1.28] tracking-[-0.022em] text-balance"
            role="status"
          >
            {holding === locks.length
              ? "All three locks hold."
              : `Your secret stays closed: ${HOW_MANY[holding]} of three still ${holding === 1 ? "holds" : "hold"}.`}
          </p>
          <ul className="mt-2">
            {locks.map(({ name, how, holds, why }) => (
              <li
                key={name}
                className="gap-y-0 gap-x-3 min-h-20 py-3 px-0 border-t border-t-draw grid-cols-[24px_minmax(0,1fr)] grid"
              >
                <Icon
                  name={holds ? "Secret" : "Close"}
                  strokeWidth={1.8}
                  className={`mt-px size-5.5 ${holds ? "text-accent-ink" : "text-danger"}`}
                />
                <p>
                  <b className="text-[17px] font-medium leading-[1.4] block">
                    {name} <span className="font-normal text-muted">{how}</span>
                  </b>
                  <span
                    key={why}
                    className="text-muted animate-[say_0.25s_var(--ease-quint)] text-[16px] leading-[1.42] block"
                  >
                    {why}
                  </span>
                </p>
              </li>
            ))}
          </ul>
          <p className="pt-3 border-t border-t-draw text-muted text-[14px]">
            Suppose someone copied the whole database. Each lock is judged on its own.
          </p>
        </div>
      </div>
    </div>
  );
}
