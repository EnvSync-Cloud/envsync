import type { ButtonHTMLAttributes } from "react";

import type { DashIconName } from "@/components/dashboard/icon-paths";
import { DashIcon } from "@/components/dashboard/icons";
import { FOCUS } from "@/components/dashboard/parts/styles";
import { cx } from "@/lib/cx";

const LOOKS = {
  main: "bg-accent text-on-accent hover:bg-[color-mix(in_oklab,var(--color-accent)_88%,white)]",
  line: "bg-dash-surface inset-ring inset-ring-dash-line-strong hover:bg-dash-raised hover:inset-ring-dash-edge [&_svg]:text-dash-soft",
  ghost: "text-dash-soft hover:bg-dash-hover hover:text-dash-text",
  danger:
    "bg-dash-bad-wash text-dash-bad inset-ring inset-ring-[color-mix(in_oklab,var(--color-dash-bad)_34%,transparent)] hover:bg-[color-mix(in_oklab,var(--color-dash-bad)_18%,var(--color-dash-bad-wash))]",
};

export function Btn({
  look = "line",
  icon,
  keys,
  collapses,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: keyof typeof LOOKS;
  icon?: DashIconName;
  keys?: string;
  collapses?: boolean;
}) {
  return (
    <button
      type="button"
      className={cx(
        "relative inline-flex h-(--control) flex-none cursor-pointer items-center justify-center gap-2 rounded-control px-3 font-medium whitespace-nowrap select-none [transition:background-color_0.12s,scale_0.14s_var(--ease-settle),box-shadow_0.12s] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50",
        FOCUS,
        LOOKS[look],
        collapses && "phone:w-(--control) phone:px-0",
        className,
      )}
      {...rest}
    >
      {icon && <DashIcon name={icon} className={cx("-ml-1 size-4", collapses && "phone:ml-0")} />}
      <span className={cx("truncate", collapses && "phone:sr-only")}>{children}</span>
      {keys && <Keys className="-mr-1" bare={look === "main"} label={keys} />}
    </button>
  );
}

export function Keys({
  label,
  bare,
  className,
}: {
  label: string;
  bare?: boolean;
  className?: string;
}) {
  return (
    <kbd
      aria-hidden="true"
      className={cx(
        "inline-grid h-4.5 min-w-4.5 place-items-center rounded-mark border px-1 font-dash text-[11px]/none font-normal phone:hidden pointer-coarse:hidden",
        bare
          ? "border-transparent bg-[#07130d21]"
          : "border-dash-line bg-dash-surface text-dash-soft",
        className,
      )}
    >
      {label}
    </kbd>
  );
}

export function IconBtn({
  icon,
  label,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: DashIconName; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "relative inline-grid size-(--control) flex-none cursor-pointer place-items-center rounded-control text-dash-soft [transition:background-color_0.12s,color_0.12s,scale_0.14s_var(--ease-settle)] hover:bg-dash-hover hover:text-dash-text active:scale-[0.94] aria-pressed:bg-dash-press aria-pressed:text-dash-text",
        FOCUS,
        className,
      )}
      {...rest}
    >
      <DashIcon name={icon} />
      {children}
    </button>
  );
}
