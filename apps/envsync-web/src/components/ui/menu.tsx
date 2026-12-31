import { Menu as Base } from "@base-ui/react/menu";
import { Fragment, type ReactNode } from "react";

import { cx } from "@/lib/cx";

import { Keys } from "./button";
import { Icon, type IconName } from "./icon";

export type MenuAct = {
  label: string;
  icon?: IconName;
  keys?: string;
  run?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Draws a line above, where a new group of actions starts. */
  line?: boolean;
  /** Present for a choice, absent for an action. */
  checked?: boolean;
};

type MenuProps = {
  label: string;
  acts: (MenuAct | false | null | undefined)[];
  icon?: IconName;
  children?: ReactNode;
  className?: string;
  align?: "start" | "end";
};

export function Menu({ label, acts, icon = "More", children, className, align = "end" }: MenuProps) {
  const shown = acts.filter((act) => !!act);
  if (shown.length === 0) return null;
  return (
    <Base.Root>
      <Base.Trigger className={cx(!children && "icon-btn", className)} aria-label={label}>
        {children ?? <Icon name={icon} />}
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner className="layer" align={align} sideOffset={5}>
          <Base.Popup className="pop">
            {shown.map((act) => (
              <Fragment key={act.label}>
                {act.line && <Base.Separator />}
                <Act act={act} />
              </Fragment>
            ))}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

function Act({ act }: { act: MenuAct }) {
  const face = (
    <>
      {act.icon && <Icon name={act.icon} />}
      <span>{act.label}</span>
    </>
  );
  if (act.checked !== undefined) {
    return (
      <Base.CheckboxItem checked={act.checked} onCheckedChange={() => act.run?.()} closeOnClick>
        {face}
        <Base.CheckboxItemIndicator>
          <Icon name="Check" />
        </Base.CheckboxItemIndicator>
      </Base.CheckboxItem>
    );
  }
  return (
    <Base.Item
      disabled={act.disabled}
      data-destructive={act.danger ? "" : undefined}
      onClick={() => act.run?.()}
    >
      {face}
      {act.keys && <Keys keys={act.keys} />}
    </Base.Item>
  );
}
