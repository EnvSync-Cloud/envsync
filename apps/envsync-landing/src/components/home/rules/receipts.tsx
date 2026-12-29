import { type CSSProperties, useState } from "react";

import { button } from "@/components/ui/button";
import { RECEIPTS } from "@/content/receipts";
import { cx } from "@/lib/cx";
import { checkChain, clock } from "@/lib/receipt-chain";

/** Eight characters are enough to see a hash change. */
function Hash({ value }: { value: string }) {
  return (
    <code className="hash" aria-label={value}>
      {[...value].map((char, at) => (
        <span key={`${at}${char}`} style={{ "--at": at } as CSSProperties} aria-hidden="true">
          {char}
        </span>
      ))}
    </code>
  );
}

const FORGED = "b";

export function Receipts() {
  const [edited, setEdited] = useState(false);
  const chain = checkChain(RECEIPTS, edited ? { [FORGED]: "Did nothing" } : {});
  return (
    <div className="min-h-0 mt-4 flex-1 text-[13px] relative">
      <ol className="py-0 px-6 m-0 list-none absolute inset-0">
        {chain.map(({ id, details, at, holds, sealed, now }) => (
          <li
            key={id}
            className={cx(
              "ml-5 px-0 pt-0 pb-5 relative before:content-[''] before:border-2 before:border-accent before:rounded-full before:w-[9px] before:h-[9px] before:absolute before:top-[5px] before:-left-5 after:content-[''] after:bg-accent after:opacity-60 after:w-px after:absolute after:top-[17px] after:-bottom-0.5 after:-left-4",
              !holds && "before:border-danger! after:bg-danger!",
            )}
          >
            <p className="text-[14px] leading-[1.4]">{details}</p>
            <span
              className={cx(
                "mt-0.5 text-muted justify-between flex",
                !holds && "[&_code]:text-danger",
              )}
            >
              <time dateTime={at}>{clock(at)}</time>
              <span className="sr-only">
                {holds ? "Matches its hash" : "No longer matches its hash"}
              </span>
              <Hash value={(holds ? sealed : now).slice(0, 8)} />
            </span>
            {id === FORGED && (
              <button
                type="button"
                className={button("surface", "sm", "mt-2")}
                onClick={() => setEdited(!edited)}
              >
                {edited ? "Put it back" : "Change this line"}
              </button>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
