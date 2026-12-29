import type { ReactNode } from "react";

import { Icon } from "@/components/ui/icon";
import type { IconName } from "@/components/ui/icon-paths";
import { cx } from "@/lib/cx";

export function Card({
  icon,
  title,
  text,
  wide,
  children,
}: {
  icon: IconName;
  title: string;
  text: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <article
      data-card={wide ? "sign" : undefined}
      className="card group/card rounded-panel bg-frame shadow-[inset_0_0_0_1px_var(--color-line)] flex-col min-w-0 flex relative overflow-clip data-[card=sign]:col-[span_2] max-md:data-[card=sign]:col-[auto] max-md:data-[card=sign]:h-121 hover:shadow-[inset_0_0_0_1px_var(--color-draw)]"
    >
      <div
        className={cx(
          "z-1 px-6 pt-6 pb-0 relative max-md:px-5 max-md:pt-6 max-md:pb-0",
          wide && "w-65.5 max-md:w-auto",
        )}
      >
        <h3 className="items-center gap-2 tracking-[-0.008em] text-[17px] leading-[1.3] flex">
          <Icon name={icon} strokeWidth={1.6} className="w-5 h-5" />
          {title}
        </h3>
        <p className="mt-3 text-muted text-[15px] leading-[1.47] [&_b]:font-medium [&_b]:text-ink">
          {text}
        </p>
      </div>
      {children}
    </article>
  );
}
