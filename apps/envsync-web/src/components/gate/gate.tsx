import { type ReactNode, useEffect, useRef } from "react";

import { CookieNotice } from "@/components/consent/cookie-notice";
import { Kernel } from "@/components/ui/marks";

type GateProps = {
  title: string;
  note?: ReactNode;
  children?: ReactNode;
  foot?: ReactNode;
  onSubmit?: () => void;
};

/** The frame of every page outside the dashboard, such as signing in. */
export function Gate({ title, note, children, foot, onSubmit }: GateProps) {
  const main = useRef<HTMLElement>(null);
  // A new title is a new step, and each step starts at its first field.
  useEffect(() => {
    main.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [title]);
  return (
    <div className="gate">
      <title>{`${title}, EnvSync`}</title>
      <main id="main" tabIndex={-1} ref={main}>
        <Kernel className="gate-mark" />
        <h1>{title}</h1>
        {note && <p className="gate-note">{note}</p>}
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit?.();
          }}
        >
          {children}
        </form>
        {foot && <div className="gate-foot">{foot}</div>}
      </main>
      <CookieNotice />
    </div>
  );
}

export const GateSteps = ({ step, of }: { step: number; of: number }) => (
  <ol className="gate-steps" aria-label={`Step ${step + 1} of ${of}`}>
    {Array.from({ length: of }, (_, index) => (
      <li key={index} data-on={index <= step || undefined} />
    ))}
  </ol>
);
