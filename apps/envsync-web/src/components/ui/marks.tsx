import type { ReactNode, SVGProps } from "react";

import { formatMoment, initials, timeAgo, useHydrated } from "@/lib/format";

export function Kernel(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" {...props}>
      <path
        d="M25.87 12.41A10.5 10.5 0 1 1 19.59 6.13"
        fill="none"
        stroke="var(--kernel-ring, var(--es-accent))"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <circle cx="16" cy="16" r="4.1" fill="currentColor" />
    </svg>
  );
}

/** A closed square for a protected environment, an open one for the rest. */
export function EnvMark({ color, closed }: { color: string; closed?: boolean }) {
  return (
    <svg className="env-mark" viewBox="0 0 16 16" aria-hidden="true" style={{ "--c": color } as object}>
      <path
        d={
          closed
            ? "M5.6 2H10.4A3.6 3.6 0 0 1 14 5.6V10.4A3.6 3.6 0 0 1 10.4 14H5.6A3.6 3.6 0 0 1 2 10.4V5.6A3.6 3.6 0 0 1 5.6 2Z"
            : "M9.6 2H5.6A3.6 3.6 0 0 0 2 5.6V10.4A3.6 3.6 0 0 0 5.6 14H10.4A3.6 3.6 0 0 0 14 10.4V6.4"
        }
      />
      <circle cx="8" cy="8" r={closed ? 2.4 : 1.7} />
    </svg>
  );
}

type AvatarProps = { name?: string | null; picture?: string | null; size?: "small" | "big" };

export function Avatar({ name, picture, size }: AvatarProps) {
  return (
    <span className="avatar" data-size={size} aria-hidden="true">
      {picture ? <img src={picture} alt="" /> : initials(name ?? "")}
    </span>
  );
}

export type PersonLike = { name: string; email?: string; picture?: string | null };

export function Person({ user, mail }: { user?: PersonLike | null; mail?: boolean }) {
  return (
    <span className="person">
      <Avatar name={user?.name} picture={user?.picture} size={mail ? undefined : "small"} />
      <span>
        <span title={user?.name}>{user?.name ?? "Someone who left"}</span>
        {mail && user?.email && <small title={user.email}>{user.email}</small>}
      </span>
    </span>
  );
}

export type Tone = "plain" | "good" | "warn" | "bad" | "info";

export const Badge = ({ tone = "plain", title, children }: { tone?: Tone; title?: string; children: ReactNode }) => (
  <span className="badge" data-tone={tone} title={title}>
    {children}
  </span>
);

export function Time({ at }: { at: string | number | Date | null | undefined }) {
  const local = useHydrated();
  if (at == null) return <span className="dim">Never</span>;
  return (
    // "Just now" on the server can be a minute ago by the time it is on screen.
    <time dateTime={new Date(at).toISOString()} title={formatMoment(at, local)} suppressHydrationWarning>
      {timeAgo(at, local)}
    </time>
  );
}

const STATUS = {
  pending: "Pending",
  applying: "Applying",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  failed: "Failed",
};
export type RequestStatus = keyof typeof STATUS;

export function Status({ status, label }: { status: RequestStatus; label?: boolean }) {
  const open = status === "pending" || status === "applying";
  return (
    <span className="status" data-status={status}>
      <svg viewBox="0 0 16 16" role="img" aria-label={STATUS[status]}>
        {open ? (
          <>
            <path d="M13.64 5.95A6 6 0 1 1 10.05 2.36" />
            <circle cx="8" cy="8" r="2" className="f" />
          </>
        ) : (
          <circle cx="8" cy="8" r="6" strokeDasharray={status === "cancelled" ? "2.2 2.5" : undefined} />
        )}
        {status === "approved" && <path d="M5.4 8.2L7.3 10L10.7 6.2" />}
        {status === "rejected" && <path d="M5.6 10.4L10.4 5.6" />}
        {status === "failed" && (
          <>
            <path d="M8 5V8.4" />
            <circle cx="8" cy="10.9" r=".6" className="f" />
          </>
        )}
      </svg>
      {label && STATUS[status]}
    </span>
  );
}

const CHANGES = { CREATE: ["+", "Added"], UPDATE: ["~", "Changed"], DELETE: ["−", "Deleted"] } as const;
export type Change = keyof typeof CHANGES;

export function Sign({ of }: { of: Change }) {
  const [sign, name] = CHANGES[of];
  return (
    <span className="sign" data-of={name} role="img" aria-label={name}>
      {sign}
    </span>
  );
}
