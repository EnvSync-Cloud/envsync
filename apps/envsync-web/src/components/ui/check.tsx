import { Checkbox } from "@base-ui/react/checkbox";
import { Switch } from "@base-ui/react/switch";
import { type ReactNode, useId } from "react";

import { cx } from "@/lib/cx";

import { Icon } from "./icon";

type CheckProps = {
  checked: boolean;
  mixed?: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  labelledBy?: string;
  disabled?: boolean;
  className?: string;
};

export function Check({ checked, mixed, onChange, label, labelledBy, disabled, className }: CheckProps) {
  return (
    <Checkbox.Root
      className={cx("check", className)}
      nativeButton
      render={<button type="button" />}
      checked={checked}
      indeterminate={mixed}
      disabled={disabled}
      onCheckedChange={(next) => onChange(next)}
      aria-label={label}
      aria-labelledby={labelledBy}
    >
      <Checkbox.Indicator>
        <Icon name={mixed ? "Aside" : "Check"} />
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}

type ChoiceProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  as?: "check" | "switch";
  disabled?: boolean;
  /** Sits before the words, such as an environment's mark. */
  mark?: ReactNode;
};

/** A checkbox or switch with its words, where pressing the words works too. */
export function Choice({ checked, onChange, label, hint, as = "check", disabled, mark }: ChoiceProps) {
  const id = useId();
  return (
    <label className="choice" data-as={as} data-disabled={disabled || undefined}>
      {as === "check" && (
        <Check checked={checked} onChange={onChange} disabled={disabled} labelledBy={id} />
      )}
      {mark}
      <span>
        <span id={id}>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
      {as === "switch" && (
        <Switch.Root
          className="switch"
          nativeButton
          render={<button type="button" />}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(next) => onChange(next)}
          aria-labelledby={id}
        >
          <Switch.Thumb />
        </Switch.Root>
      )}
    </label>
  );
}
