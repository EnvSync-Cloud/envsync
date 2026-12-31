import { Tooltip } from "@base-ui/react/tooltip";
import type { ComponentProps, ReactNode } from "react";

import { cx } from "@/lib/cx";
import { useHydrated } from "@/lib/format";

import { Icon, type IconName } from "./icon";

const isApple = () => /Mac|iPhone|iPad/.test(navigator.platform);
const NAMES: Record<string, string> = { enter: "↵", escape: "Esc", shift: "Shift", arrowdown: "↓" };

function readKeys(keys: string, apple: boolean) {
  const parts = keys.split("+").map((part) => {
    if (part === "mod") return apple ? "⌘" : "Ctrl";
    return NAMES[part] ?? part.toUpperCase();
  });
  return parts.join(apple ? "" : "+");
}

export function Keys({ keys }: { keys: string }) {
  const hydrated = useHydrated();
  return (
    <kbd className="keys" aria-hidden="true">
      {readKeys(keys, hydrated && isApple())}
    </kbd>
  );
}

export type ButtonLook = "line" | "main" | "danger" | "ghost";

type ButtonProps = ComponentProps<"button"> & {
  look?: ButtonLook;
  icon?: IconName;
  /** Shown instead of the label while the work runs. The button can't be pressed meanwhile. */
  busy?: string | false;
  keys?: string;
};

export function Button({
  look = "line",
  icon,
  busy,
  keys,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={cx("btn", className)}
      data-look={look}
      aria-busy={busy ? true : undefined}
      disabled={disabled || !!busy}
      aria-keyshortcuts={keys}
      {...rest}
    >
      {busy ? <i className="spin" aria-hidden="true" /> : icon && <Icon name={icon} />}
      <span>{busy || children}</span>
      {keys && !busy && <Keys keys={keys} />}
    </button>
  );
}

type IconButtonProps = ComponentProps<"button"> & {
  icon: IconName;
  label: string;
  keys?: string;
  side?: "top" | "bottom" | "left" | "right";
};

/** An icon alone, so its name is always there for a tooltip and a screen reader. */
export function IconButton({ icon, label, keys, side = "bottom", className, ...rest }: IconButtonProps) {
  return (
    <Tip label={label} keys={keys} side={side}>
      <button
        type="button"
        className={cx("icon-btn", className)}
        aria-label={label}
        aria-keyshortcuts={keys}
        {...rest}
      >
        <Icon name={icon} />
      </button>
    </Tip>
  );
}

type TipProps = {
  label: ReactNode;
  keys?: string;
  side?: IconButtonProps["side"];
  children: React.ReactElement<Record<string, unknown>>;
};

export function Tip({ label, keys, side = "bottom", children }: TipProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner className="layer" side={side} sideOffset={6}>
          <Tooltip.Popup className="tip">
            {label}
            {keys && <Keys keys={keys} />}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
