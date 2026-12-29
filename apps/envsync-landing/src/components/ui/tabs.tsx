import { Tabs } from "@base-ui/react/tabs";
import type { ReactNode } from "react";

import { cx } from "@/lib/cx";

export const TabsRoot = Tabs.Root;
export const TabsTab = Tabs.Tab;
export const TabsPanel = Tabs.Panel;

export function TabsList({
  label,
  className,
  indicator,
  children,
}: {
  label: string;
  className: string;
  indicator: string;
  children: ReactNode;
}) {
  return (
    <Tabs.List aria-label={label} activateOnFocus className={cx("relative isolate", className)}>
      <Tabs.Indicator
        className={cx(
          "absolute top-0 left-0 -z-1 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) translate-y-(--active-tab-top) transition-[translate,width] duration-250 ease-quint",
          indicator,
        )}
      />
      {children}
    </Tabs.List>
  );
}

export function Pills<Value extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly (readonly [Value, string])[];
  className?: string;
}) {
  return (
    <Tabs.Root
      value={value}
      onValueChange={(next) => onChange(next as Value)}
      className={className}
    >
      <TabsList
        label={label}
        className="inline-flex rounded-full border border-line p-1"
        indicator="rounded-full bg-ink"
      >
        {options.map(([id, name]) => (
          <Tabs.Tab
            key={id}
            value={id}
            className="min-h-10 py-0 px-4 rounded-full whitespace-nowrap text-muted cursor-pointer text-[15px] font-medium transition-[color] duration-200 ease-[ease] max-md:py-0 max-md:text-[14px] aria-selected:text-ground pointer-coarse:min-h-11 max-md:px-2.5 max-[346px]:px-1.5 max-[346px]:text-[13px]"
          >
            {name}
          </Tabs.Tab>
        ))}
      </TabsList>
    </Tabs.Root>
  );
}
