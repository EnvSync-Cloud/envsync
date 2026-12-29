import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ReactNode } from "react";

import { cx } from "@/lib/cx";

/** The whole label is the target. `danger` is for a switch that breaks something when on. */
export function Switch({
  label,
  checked,
  onChange,
  danger,
  words,
  className,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  danger?: boolean;
  words?: [off: string, on: string];
  className?: string;
}) {
  return (
    <label
      className={cx(
        "group/switch items-center gap-3 cursor-pointer min-h-11 text-[15px] font-medium inline-flex",
        className,
      )}
    >
      {label}
      <BaseSwitch.Root
        checked={checked}
        onCheckedChange={onChange}
        className={cx(
          "inline-flex h-6.5 w-11.5 flex-none cursor-pointer rounded-full bg-off p-[3px] transition-[background-color] duration-250",
          danger ? "data-checked:bg-danger" : "data-checked:bg-accent",
        )}
      >
        <BaseSwitch.Thumb className="size-5 rounded-full bg-white [transition:translate_0.25s_var(--ease-quint),width_0.16s_var(--ease-quint)] group-active/switch:w-[25px] data-checked:translate-x-5 group-active/switch:data-checked:translate-x-[15px]" />
      </BaseSwitch.Root>
      {words && (
        <span aria-hidden="true" className="w-5.5 text-muted font-normal">
          {words[Number(checked)]}
        </span>
      )}
    </label>
  );
}
