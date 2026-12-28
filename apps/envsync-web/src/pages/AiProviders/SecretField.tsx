import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

const inputClass =
  "mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 pr-9 text-sm text-foreground";

type SecretFieldProps = {
  label: string;
  name: string;
  value: string;
  testId: string;
  onChange: (value: string) => void;
  reveal?: boolean;
};

export function SecretField({ label, name, value, testId, onChange, reveal = false }: SecretFieldProps) {
  const [show, setShow] = useState(reveal);
  const visible = reveal || show;

  return (
    <label className="block text-xs text-muted-foreground">
      {label}
      <span className="relative mt-1 block">
        <input
          data-testid={testId}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          className={inputClass}
        />
        <button
          type="button"
          data-testid={`${testId}-toggle`}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          aria-label={visible ? "Hide provider key" : "Show provider key"}
          onClick={() => setShow((current) => !current)}
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </span>
    </label>
  );
}
