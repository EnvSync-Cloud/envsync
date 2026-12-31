import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Select } from "@base-ui/react/select";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";

import { cx } from "@/lib/cx";

import { EnvMark } from "./marks";
import { Icon, type IconName } from "./icon";

export type Option<V extends string = string> = {
  value: V;
  label: string;
  hint?: string;
  icon?: IconName;
  color?: string;
  protected?: boolean;
};

type PickProps<V extends string> = {
  label: string;
  value: V | null | undefined;
  options: readonly Option<V>[];
  onPick: (value: V) => void;
  placeholder?: string;
  icon?: IconName;
  disabled?: boolean;
  id?: string;
  /** Without a border, for use inside a row. */
  bare?: boolean;
  className?: string;
};

const face = (option: Option | undefined, icon?: IconName) => {
  if (option?.color) return <EnvMark color={option.color} closed={option.protected} />;
  const name = option?.icon ?? icon;
  return name && <Icon name={name} />;
};

export function Pick<V extends string>(props: PickProps<V>) {
  const { label, value, options, onPick, placeholder, icon, disabled, id, bare, className } = props;
  const picked = options.find((option) => option.value === value);
  return (
    <Select.Root
      items={options}
      value={value || null}
      disabled={disabled}
      onValueChange={(next) => next && onPick(next as V)}
    >
      <Select.Trigger
        id={id}
        className={cx("pick", className)}
        data-bare={bare || undefined}
        aria-label={label}
      >
        {face(picked, icon)}
        <Select.Value placeholder={placeholder} />
        <Icon name="Pick" />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          className="layer"
          sideOffset={5}
          align="start"
          alignItemWithTrigger={false}
        >
          <Select.Popup className="pop">
            {options.map((option) => (
              <Select.Item key={option.value} value={option.value}>
                {face(option)}
                <Select.ItemText render={<span />}>
                  {option.label}
                  {option.hint && <small>{option.hint}</small>}
                </Select.ItemText>
                <Select.ItemIndicator>
                  <Icon name="Check" />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

type SegmentsProps<V extends string> = {
  label: string;
  value: V;
  options: readonly { value: V; label: string; icon?: IconName; count?: number }[];
  onPick: (value: V) => void;
  className?: string;
  disabled?: boolean;
};

export function Segments<V extends string>({
  label,
  value,
  options,
  onPick,
  className,
  disabled,
}: SegmentsProps<V>) {
  const root = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<CSSProperties>();
  useLayoutEffect(() => {
    const group = root.current;
    if (!group) return;
    const measure = () => {
      const on = group.querySelector<HTMLElement>('[aria-checked="true"]');
      if (!on) return setSpot({ display: "none" });
      setSpot({ left: on.offsetLeft, top: on.offsetTop, width: on.offsetWidth, height: on.offsetHeight });
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(group);
    return () => watcher.disconnect();
  }, [value, options.length]);
  return (
    <RadioGroup
      ref={root}
      className={cx("segments", className)}
      aria-label={label}
      value={value}
      onValueChange={(next) => onPick(next as V)}
      disabled={disabled}
    >
      {spot && <span className="segments-on" style={spot} />}
      {options.map((option) => (
        <Radio.Root key={option.value} value={option.value} nativeButton render={<button type="button" />}>
          {option.icon && <Icon name={option.icon} />}
          {option.label}
          {option.count != null && <small>{option.count}</small>}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
