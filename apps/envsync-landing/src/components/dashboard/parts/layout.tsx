import type { ReactNode } from "react";

import { DashIcon } from "@/components/dashboard/icons";
import { CARD, CUT, HOVER, SMALL } from "@/components/dashboard/parts/styles";
import { cx } from "@/lib/cx";

export const Tools = ({ children }: { children: ReactNode }) => (
  <div className="sticky left-0 flex flex-none flex-wrap items-center gap-2 px-5 py-2 phone:px-4">
    {children}
  </div>
);

export const PageNote = ({ children }: { children: ReactNode }) => (
  <p className="w-full text-dash-soft">{children}</p>
);

export function Section({
  title,
  text,
  action,
  children,
}: {
  title: string;
  text?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <header className="flex min-h-(--control) items-center gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="font-medium text-[14px]">{title}</h4>
          {text && <p className="mt-0.5 text-dash-soft">{text}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export const Lines = ({ children }: { children: ReactNode }) => (
  <div className={`${CARD} overflow-hidden [&>*+*]:border-t [&>*+*]:border-dash-line`}>
    {children}
  </div>
);

const LINE = "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left";

export function Line({
  start,
  title,
  small,
  end,
  wraps,
  onClick,
}: {
  start?: ReactNode;
  title: string;
  small?: string;
  end?: ReactNode;
  wraps?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      {start}
      <span className="grid min-w-0 flex-1">
        <span className={wraps ? "" : CUT}>{title}</span>
        {small && <span className={cx(SMALL, !wraps && CUT)}>{small}</span>}
      </span>
      {end}
    </>
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={`${LINE} ${HOVER} cursor-pointer focus-visible:-outline-offset-2`}
    >
      {body}
    </button>
  ) : (
    <div className={LINE}>{body}</div>
  );
}

export const Next = () => <DashIcon name="next" className="size-4 text-dash-soft" />;
