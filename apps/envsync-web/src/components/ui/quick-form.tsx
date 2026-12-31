import { type ReactNode, useEffect, useState } from "react";

import { Choice } from "./check";
import { FormDialog } from "./dialog";
import { Field, TextArea, TextField } from "./fields";
import { type Option, Pick, Segments } from "./pick";

export function useForm<F extends object>(open: boolean, start: () => F) {
  const [form, setForm] = useState(start);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!open) return;
    setForm(start());
    setTried(false);
    // The starting values belong to the moment it opens, not to later renders.
  }, [open]);
  const set = (change: Partial<F>) => setForm((current) => ({ ...current, ...change }));
  return { form, set, tried, setTried };
}

type Values = Record<string, string | boolean>;

export type FormField<F extends Values> = {
  id: keyof F & string;
  label: string;
  as?: "text" | "code" | "secret" | "number" | "area" | "pick" | "tabs" | "switch";
  hint?: ReactNode | ((form: F) => ReactNode);
  placeholder?: string;
  options?: readonly Option[] | ((form: F) => readonly Option[]);
  /** What is wrong with it, or nothing. Checked when the form is sent. */
  check?: (form: F) => string | false | null | undefined;
  show?: (form: F) => boolean;
  /** Other fields to change along with this one. */
  then?: (value: string, form: F) => Partial<F>;
  /** Shares a row with the half that follows it. */
  half?: boolean;
};

type QuickFormProps<F extends Values> = {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: ReactNode;
  submit: string;
  fields: FormField<F>[];
  start: () => F;
  onSave: (form: F) => Promise<boolean | void> | boolean | void;
  wide?: boolean;
  children?: (form: F) => ReactNode;
};

export const required =
  <F extends Values>(id: keyof F & string, message: string) =>
  (form: F) =>
    !String(form[id]).trim() && message;

export function isHttps(text: string) {
  try {
    return new URL(text.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

export const httpsOnly =
  <F extends Values>(id: keyof F & string) =>
  (form: F) =>
    !isHttps(String(form[id])) && "Use a full address that starts with https://";

/** A dialog described as a list of fields, for forms that need nothing special. */
export function QuickForm<F extends Values>(props: QuickFormProps<F>) {
  const { open, onClose, title, note, submit, fields, start, onSave, wide, children } = props;
  const { form, set, tried, setTried } = useForm(open, start);
  const shown = fields.filter((field) => !field.show || field.show(form));
  const first = shown.find((field) => !["pick", "tabs", "switch"].includes(field.as ?? "text"))?.id;
  const draw = (field: FormField<F>) => (
    <QuickField
      key={field.id}
      field={field}
      form={form}
      tried={tried}
      autoFocus={field.id === first}
      onChange={(value) =>
        set({ [field.id]: value, ...field.then?.(String(value), form) } as Partial<F>)
      }
    />
  );
  const rows: ReactNode[] = [];
  for (let index = 0; index < shown.length; index++) {
    const field = shown[index]!;
    const next = shown[index + 1];
    if (field.half && next?.half) {
      rows.push(
        <div className="pair" key={field.id}>
          {draw(field)}
          {draw(next)}
        </div>,
      );
      index++;
    } else rows.push(draw(field));
  }
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={title}
      note={note}
      submit={submit}
      wide={wide}
      onSubmit={() => {
        setTried(true);
        return shown.some((field) => field.check?.(form)) ? false : onSave(form);
      }}
    >
      {rows}
      {children?.(form)}
    </FormDialog>
  );
}

type QuickFieldProps<F extends Values> = {
  field: FormField<F>;
  form: F;
  tried: boolean;
  autoFocus: boolean;
  onChange: (value: string | boolean) => void;
};

function QuickField<F extends Values>({ field, form, tried, autoFocus, onChange }: QuickFieldProps<F>) {
  const { as = "text", label, placeholder } = field;
  const value = form[field.id];
  const text = String(value ?? "");
  const error = tried && field.check?.(form);
  const hint = typeof field.hint === "function" ? field.hint(form) : field.hint;
  const options = (typeof field.options === "function" ? field.options(form) : field.options) ?? [];
  if (as === "switch") {
    return <Choice as="switch" checked={!!value} onChange={onChange} label={label} hint={hint} />;
  }
  if (as === "tabs") return <Segments label={label} value={text} onPick={onChange} options={options} />;
  if (as === "pick") {
    return (
      <Field label={label} hint={hint} error={error}>
        <Pick
          label={label}
          value={text}
          placeholder={options.length ? (placeholder ?? "Pick one") : "Nothing to pick yet"}
          disabled={!options.length}
          onPick={onChange}
          options={options}
        />
      </Field>
    );
  }
  const common = { label, hint, error, placeholder, value: text, autoFocus };
  if (as === "area") return <TextArea {...common} mono rows={4} onChange={onChange} />;
  return (
    <TextField
      {...common}
      mono={as !== "text"}
      type={as === "secret" ? "password" : "text"}
      autoComplete={as === "secret" ? "new-password" : "off"}
      inputMode={as === "number" ? "numeric" : undefined}
      onChange={(next) => onChange(as === "number" ? next.replace(/\D/g, "") : next)}
    />
  );
}
