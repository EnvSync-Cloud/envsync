import { type ComponentProps, type ReactNode, useId } from "react";

import { cx } from "@/lib/cx";

type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  /** False or empty while the field is fine. */
  error?: string | false | null;
  children: ReactNode;
  id?: string;
  aside?: ReactNode;
};

export function Field({ label, hint, error, children, id, aside }: FieldProps) {
  const note = id && `${id}-note`;
  return (
    <div className="field" data-bad={error ? true : undefined}>
      <div className="field-top">
        <label htmlFor={id}>{label}</label>
        {aside && <span>{aside}</span>}
      </div>
      {children}
      {error ? (
        <p className="field-error" id={note} role="alert">
          {error}
        </p>
      ) : (
        hint && <p id={note}>{hint}</p>
      )}
    </div>
  );
}

type TextProps = Omit<FieldProps, "children"> & {
  value: string;
  onChange: (value: string) => void;
  mono?: boolean;
};

export function TextField(
  props: TextProps & Omit<ComponentProps<"input">, "onChange" | "value" | "id">,
) {
  const { label, value, onChange, hint, error, mono, aside, id, className, autoFocus, ...rest } = props;
  const own = useId();
  const name = id ?? own;
  return (
    <Field label={label} hint={hint} error={error} id={name} aside={aside}>
      <input
        className={cx("input", className)}
        data-mono={mono || undefined}
        data-autofocus={autoFocus || undefined}
        autoComplete="off"
        spellCheck={false}
        {...rest}
        id={name}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${name}-note` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

export function TextArea(
  props: TextProps & Omit<ComponentProps<"textarea">, "onChange" | "value" | "id">,
) {
  const { label, value, onChange, hint, error, mono, aside, id, autoFocus, ...rest } = props;
  const own = useId();
  const name = id ?? own;
  return (
    <Field label={label} hint={hint} error={error} id={name} aside={aside}>
      <textarea
        className="input"
        data-mono={mono || undefined}
        data-autofocus={autoFocus || undefined}
        rows={3}
        spellCheck={!mono}
        {...rest}
        id={name}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${name}-note` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}
