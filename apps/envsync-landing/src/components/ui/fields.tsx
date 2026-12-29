import { type ComponentProps, type ReactNode, useState } from "react";

import { button } from "@/components/ui/button";
import { cx } from "@/lib/cx";

export const FIELD =
  "min-h-12 w-full rounded-control bg-ground px-4 text-[16px] text-ink inset-ring inset-ring-line-strong placeholder:text-muted disabled:opacity-60 aria-invalid:inset-ring-danger";

export function Labelled({
  id,
  label,
  optional,
  error,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-[15px] font-medium">
        {label}
        {optional && <span className="font-normal text-muted"> (optional)</span>}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="mt-2 text-[15px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

type FieldProps = Omit<ComponentProps<"input">, "onChange"> & {
  id: string;
  label: string;
  error?: string;
  onChange: (value: string) => void;
};

export function Field({
  id,
  label,
  error,
  required = true,
  className,
  onChange,
  ...rest
}: FieldProps) {
  return (
    <Labelled id={id} label={label} optional={!required} error={error}>
      <input
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cx(FIELD, className)}
        onChange={(event) => onChange(event.target.value)}
        {...rest}
      />
    </Labelled>
  );
}

export function PasswordField({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <Labelled id="password" label="Password">
      <div className="relative">
        <input
          id="password"
          type={shown ? "text" : "password"}
          autoComplete="new-password"
          required
          value={value}
          disabled={disabled}
          className={cx(FIELD, "pr-18")}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          aria-pressed={shown}
          aria-label="Show what you typed"
          className="absolute inset-y-0 right-0 min-w-16 cursor-pointer px-4 text-[15px] text-muted hover:text-ink"
          onClick={() => setShown(!shown)}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
    </Labelled>
  );
}

export function FormError({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p
      role="alert"
      className="rounded-control bg-danger/10 px-4 py-3 text-[15px] text-danger wrap-anywhere"
    >
      {children}
    </p>
  );
}

export function Submit({
  busy,
  disabled,
  busyWords,
  children,
}: {
  busy: boolean;
  disabled?: boolean;
  busyWords: string;
  children: string;
}) {
  return (
    <button
      type="submit"
      disabled={busy || disabled}
      aria-busy={busy}
      className={button("main", "lg", "w-full")}
    >
      {busy ? busyWords : children}
    </button>
  );
}
