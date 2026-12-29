import { Select as BaseSelect } from "@base-ui/react/select";

import { FIELD } from "@/components/ui/fields";
import { Icon } from "@/components/ui/icon";
import { cx } from "@/lib/cx";

export function Select({
  id,
  value,
  placeholder,
  options,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  placeholder: string;
  options: readonly string[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <BaseSelect.Root
      value={value || null}
      onValueChange={(next) => onChange(next ?? "")}
      disabled={disabled}
    >
      <BaseSelect.Trigger
        id={id}
        className={cx(FIELD, "flex cursor-pointer items-center justify-between text-left")}
      >
        <BaseSelect.Value placeholder={placeholder} className="data-placeholder:text-muted" />
        <Icon name="Pick" className="size-4 text-muted" />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={6} alignItemWithTrigger={false} className="z-60">
          <BaseSelect.Popup className="w-(--anchor-width) rounded-card bg-surface p-1 inset-ring inset-ring-line shadow-[0_24px_60px_#0000004d] outline-none">
            {options.map((option) => (
              <BaseSelect.Item
                key={option}
                value={option}
                className="flex min-h-10 cursor-pointer items-center justify-between rounded-control px-3 text-[16px] outline-none select-none data-highlighted:bg-soft-hover pointer-coarse:min-h-11"
              >
                <BaseSelect.ItemText>{option}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator>
                  <Icon name="Check" className="size-4 text-accent-ink" />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
