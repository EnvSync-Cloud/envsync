import { useState } from "react";

import { Icon } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { cx } from "@/lib/cx";

const TWINS = [
  {
    id: "new",
    name: "ML-KEM-768",
    kind: "The new one",
    text: "Chosen by NIST in 2024 as a standard, FIPS 203. It rests on lattice problems, which no known quantum method solves quickly.",
  },
  {
    id: "old",
    name: "X25519",
    kind: "The proven one",
    text: "The elliptic curve behind most secure websites. It has been picked at for twenty years, but a large quantum computer would break it.",
  },
];
const DOOR = [
  "Locked by both.",
  "Still locked. The other one is enough.",
  "Only with both broken does the lock open.",
];

/** The two halves of X-Wing. Break one and the lock still holds. */
export function TwinDemo() {
  const [broken, setBroken] = useState<string[]>([]);
  const open = broken.length === TWINS.length;
  return (
    <div className="gap-3 mt-8 grid-cols-[1fr_1fr] grid max-md:grid-cols-1">
      {TWINS.map(({ id, name, kind, text }) => {
        const down = broken.includes(id);
        return (
          <section
            key={id}
            aria-label={name}
            className="px-6 pt-6 pb-4 rounded-panel bg-frame shadow-[inset_0_0_0_1px_var(--color-line)] transition-[background-color] duration-300 ease-[ease] relative max-md:px-5 max-md:pt-5 max-md:pb-3"
          >
            <p className="text-accent-ink text-[15px]">{kind}</p>
            <h3
              className={cx(
                "mt-1 font-display font-medium text-[clamp(30px,3.6vw,46px)]/[1.1] tracking-[-0.036em] transition-[color] duration-300 ease-[ease]",
                down && "text-muted line-through decoration-danger [text-decoration-thickness:3px]",
              )}
            >
              {name}
            </h3>
            <p className="min-h-19.5 my-3 mx-0 text-muted text-[17px] max-md:min-h-0">{text}</p>
            <Switch
              danger
              label="Suppose it’s broken"
              checked={down}
              onChange={(on) =>
                setBroken(on ? [...broken, id] : broken.filter((one) => one !== id))
              }
              className="flex-row-reverse"
            />
          </section>
        );
      })}
      <p
        className="justify-center items-center gap-2 mt-2 col-span-full text-[16px] leading-[1.4] flex"
        role="status"
      >
        <Icon
          name={open ? "Alert" : "Secret"}
          strokeWidth={1.7}
          className={`size-5 ${open ? "text-danger" : "text-accent-ink"}`}
        />
        {DOOR[broken.length]}
      </p>
    </div>
  );
}
