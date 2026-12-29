import {
  DASH_ICONS,
  type DashIconName,
  SERVICE_MARKS,
  type ServiceName,
} from "@/components/dashboard/icon-paths";
import type { EnvName, RequestStatus } from "@/content/dashboard";
import { cx } from "@/lib/cx";

export function DashIcon({
  name,
  className = "size-4",
}: {
  name: DashIconName;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cx("flex-none", className)}
      dangerouslySetInnerHTML={{ __html: DASH_ICONS[name] }}
    />
  );
}

const ENV_COLORS: Record<EnvName, string> = {
  Development: "#3b82f6",
  Staging: "#eab308",
  Production: "#ec4899",
};

export function EnvMark({ env }: { env: EnvName }) {
  const closed = env === "Production";
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="size-3.5 flex-none"
      style={{ color: ENV_COLORS[env] }}
    >
      <path
        d={
          closed
            ? "M5.6 2H10.4A3.6 3.6 0 0 1 14 5.6V10.4A3.6 3.6 0 0 1 10.4 14H5.6A3.6 3.6 0 0 1 2 10.4V5.6A3.6 3.6 0 0 1 5.6 2Z"
            : "M9.6 2H5.6A3.6 3.6 0 0 0 2 5.6V10.4A3.6 3.6 0 0 0 5.6 14H10.4A3.6 3.6 0 0 0 14 10.4V6.4"
        }
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
      />
      <circle cx="8" cy="8" r={closed ? 2.4 : 1.7} fill="currentColor" />
    </svg>
  );
}

const OPEN_RING = "M13.64 5.95A6 6 0 1 1 10.05 2.36";

const STATUSES: Record<RequestStatus, { name: string; color: string }> = {
  pending: { name: "Pending", color: "text-dash-warn" },
  applying: { name: "Applying", color: "animate-[spin_0.9s_linear_infinite] text-dash-good" },
  approved: { name: "Approved", color: "text-dash-good" },
  rejected: { name: "Rejected", color: "text-dash-bad" },
  failed: { name: "Failed", color: "text-dash-bad" },
  cancelled: { name: "Cancelled", color: "" },
};

export function Status({ status, named }: { status: RequestStatus; named?: boolean }) {
  const { name, color } = STATUSES[status];
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-dash-soft">
      <svg
        viewBox="0 0 16 16"
        role="img"
        aria-label={named ? undefined : name}
        aria-hidden={named}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cx("size-4 flex-none", color)}
      >
        {status === "pending" && (
          <>
            <path d={OPEN_RING} />
            <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
          </>
        )}
        {status === "applying" && <path d={OPEN_RING} />}
        {status !== "pending" && status !== "applying" && (
          <circle
            cx="8"
            cy="8"
            r="6"
            strokeDasharray={status === "cancelled" ? "2.2 2.5" : undefined}
          />
        )}
        {status === "approved" && <path d="M5.4 8.2L7.3 10L10.7 6.2" />}
        {status === "rejected" && <path d="M5.6 10.4L10.4 5.6" />}
        {status === "failed" && (
          <>
            <path d="M8 5V8.4" />
            <circle cx="8" cy="10.9" r=".6" fill="currentColor" stroke="none" />
          </>
        )}
      </svg>
      {named && name}
    </span>
  );
}

export function ServiceMark({ name }: { name: ServiceName }) {
  const { viewBox, body } = SERVICE_MARKS[name];
  return (
    <span className="grid size-7 flex-none place-items-center rounded-control bg-dash-press">
      <svg
        viewBox={viewBox}
        aria-hidden="true"
        className="block size-[19px]"
        dangerouslySetInnerHTML={{ __html: body }}
      />
    </span>
  );
}
