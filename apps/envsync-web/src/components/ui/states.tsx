import type { ReactNode, SVGProps } from "react";

import { cx } from "@/lib/cx";

import { Icon, type IconName } from "./icon";

function Mascot(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" {...props}>
      <ellipse cx="80" cy="172" rx="15" ry="8.5" fill="currentColor" />
      <ellipse cx="120" cy="172" rx="15" ry="8.5" fill="currentColor" />
      <path
        d="M154.5 78.2A58 58 0 1 1 119.8 43.5"
        fill="none"
        stroke="var(--es-accent)"
        strokeWidth="26"
        strokeLinecap="round"
      />
      <circle cx="100" cy="98" r="33" fill="currentColor" />
      <rect x="81" y="91.5" width="14" height="5" rx="2.5" fill="var(--es-bg)" />
      <rect x="105" y="91.5" width="14" height="5" rx="2.5" fill="var(--es-bg)" />
    </svg>
  );
}

export type SketchKind = "keys" | "cards" | "requests" | "people" | "log" | "history";

const FIRST_LINES = [62, 44, 54];
const SECOND_LINES = [38, 56, 32];

/** A faint outline of what the page will look like once it has something in it. */
function Sketch({ of }: { of: SketchKind }) {
  const rows = of === "cards" ? [0, 1] : [0, 1, 2];
  const twoLines = of === "cards" || of === "requests" || of === "people";
  return (
    <div className="sketch" data-of={of} aria-hidden="true">
      <Mascot />
      {of === "history" ? (
        <div className="sketch-line">
          {[0, 1, 2, 3, 4].map((dot) => (
            <i key={dot} />
          ))}
        </div>
      ) : (
        <div className="sketch-rows">
          {rows.map((row) => (
            <div key={row}>
              <i />
              <span>
                <b style={{ width: `${FIRST_LINES[row]}%` }} />
                {twoLines && <b style={{ width: `${SECOND_LINES[row]}%` }} />}
              </span>
              {of === "keys" && <em>{"•".repeat(8)}</em>}
              {of === "log" && <b />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type EmptyProps = {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
  /** For a page nobody has used yet, instead of an icon. */
  sketch?: SketchKind;
};

export function Empty({ title, children, action, icon, sketch }: EmptyProps) {
  return (
    <div className="empty" data-first={sketch ? "" : undefined}>
      {sketch ? (
        <Sketch of={sketch} />
      ) : (
        icon && (
          <span className="empty-icon">
            <Icon name={icon} />
          </span>
        )
      )}
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action && <div>{action}</div>}
    </div>
  );
}

type NoteProps = { icon?: IconName; tone?: "warn" | "bad" | "good" | "info"; children: ReactNode; action?: ReactNode };

export const Note = ({ icon, tone, children, action }: NoteProps) => (
  <div className="note" data-tone={tone}>
    {icon && <Icon name={icon} />}
    <div>{children}</div>
    {action}
  </div>
);

export const Skeleton = ({ rows = 9, className }: { rows?: number; className?: string }) => (
  <div className={cx("skeleton", className)} role="status" aria-label="Loading">
    {Array.from({ length: rows }, (_, row) => (
      <div key={row}>
        <i style={{ width: `${18 + ((row * 13) % 17)}%` }} />
        <i style={{ width: `${12 + ((row * 7) % 9)}%` }} />
        <i />
      </div>
    ))}
  </div>
);

export const Facts = ({ facts }: { facts: [name: ReactNode, value: ReactNode][] }) => (
  <dl className="facts">
    {facts.map(([name, value], index) => (
      <div key={index}>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

type SectionProps = { title: string; note?: ReactNode; actions?: ReactNode; children?: ReactNode; id?: string };

export const Section = ({ title, note, actions, children, id }: SectionProps) => (
  <section className="section" id={id}>
    <header>
      <div>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      {actions}
    </header>
    {children}
  </section>
);

export const Column = ({ children }: { children: ReactNode }) => <div className="column">{children}</div>;
