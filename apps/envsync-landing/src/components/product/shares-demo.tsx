import { useState } from "react";

import { Icon } from "@/components/ui/icon";
import { announce } from "@/lib/announce";
import { cx, flag } from "@/lib/cx";

const NEEDED = 3;
const PEOPLE = ["Priya", "Maya", "Dev", "Tom", "Ana"];

export function SharesDemo() {
  const [given, setGiven] = useState(["Priya"]);
  const left = Math.max(0, NEEDED - given.length);
  const lit = left ? "text-muted" : "text-accent-ink";

  const press = (person: string) => {
    const next = given.includes(person)
      ? given.filter((name) => name !== person)
      : [...given, person];
    setGiven(next);
    const more = NEEDED - next.length;
    announce(more > 0 ? `${more} more needed` : "Root key rebuilt");
  };

  return (
    <div className="shares grid">
      <div
        className={cx(
          "min-w-47.5 py-4 px-6 border border-draw rounded-card bg-surface justify-self-center justify-items-center transition-[border-color] duration-300 ease-[ease] grid",
          !left && "border-accent",
        )}
      >
        <Icon
          name="Secret"
          strokeWidth={1.6}
          className={`size-8.5 transition-colors duration-300 ${left ? "text-mark" : lit}`}
        />
        <b className="mt-2 text-[16px] font-medium">Root key</b>
        <span className={`text-[15px] ${lit}`}>
          {left ? `${left} more ${left === 1 ? "part" : "parts"} needed` : "Rebuilt"}
        </span>
      </div>
      <svg viewBox="0 0 600 130" preserveAspectRatio="none" aria-hidden="true">
        {PEOPLE.map((person, at) => {
          const x = 60 + at * 120;
          return (
            <path
              key={person}
              d={`M${x} 130C${x} 60 300 70 300 0`}
              data-lit={flag(given.includes(person))}
            />
          );
        })}
      </svg>
      <div
        className="grid grid-cols-5"
        role="group"
        aria-label="People who hold a part of the root key"
      >
        {PEOPLE.map((person) => (
          <button
            key={person}
            type="button"
            aria-pressed={given.includes(person)}
            aria-label={`${person}’s part`}
            onClick={() => press(person)}
            className="group/person justify-self-center justify-items-center gap-2 min-w-16 pb-2 rounded-card text-ink cursor-pointer text-[15px] grid max-md:min-w-0 max-md:text-[14px]"
          >
            <i
              aria-hidden="true"
              className="border border-draw bg-surface w-12 h-12 font-sans font-medium text-[16px]/[1] [transition:background-color_0.2s,color_0.2s,transform_0.16s_var(--ease-quint)] rounded-full place-items-center grid not-italic group-hover/person:border-mark group-active/person:transform-[scale(0.94)] group-aria-pressed/person:border-transparent group-aria-pressed/person:bg-accent group-aria-pressed/person:text-on-accent"
            >
              {person[0]}
            </i>
            {person}
          </button>
        ))}
      </div>
    </div>
  );
}
