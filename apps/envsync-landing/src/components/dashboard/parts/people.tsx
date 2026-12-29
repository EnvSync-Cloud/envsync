import { CUT } from "@/components/dashboard/parts/styles";
import { cx } from "@/lib/cx";

const initials = (name: string) =>
  name
    .split(" ")
    .map(([letter]) => letter)
    .join("");

export function Avatar({
  name,
  big,
  className = "bg-dash-press",
}: {
  name: string;
  big?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-grid flex-none place-items-center rounded-full font-medium",
        big ? "size-6.5 text-[11px]" : "size-5 text-[9.5px]",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

export const Person = ({ name }: { name: string }) => (
  <span className="inline-flex max-w-full min-w-0 items-center gap-2">
    <Avatar name={name} />
    <span className={CUT}>{name}</span>
  </span>
);

export const People = ({ names }: { names: string[] }) => (
  <span className="inline-flex items-center gap-1">
    {names.map((name) => (
      <Avatar
        key={name}
        name={name}
        className="bg-dash-raised shadow-[0_0_0_1px_var(--color-dash-line),0_0_0_2px_var(--color-dash)]"
      />
    ))}
  </span>
);
