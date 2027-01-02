import type { FormEvent, ReactNode } from "react";

import { button } from "@/components/ui/button";
import { CardPage } from "@/components/onboarding/card";
import { Field, FormError, Submit } from "@/components/ui/fields";
import type { DeviceScopeChoice } from "@/lib/auth-api";

export function DeviceCodeStep({
  code,
  error,
  busy,
  onChange,
  onSubmit,
  onCancel,
}: {
  code: string;
  error: string | null;
  busy: boolean;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
}) {
  return (
    <CardPage title="Connect a device" lead="Enter the code shown in your terminal.">
      <form onSubmit={onSubmit} className="grid gap-4">
        <Field
          id="device-code"
          label="Device code"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          value={code}
          disabled={busy}
          onChange={onChange}
          data-testid="auth-device-code"
        />
        {error && <FormError>{error}</FormError>}
        <Submit busy={busy} busyWords="Checking…" disabled={!code.trim()}>
          Continue
        </Submit>
      </form>
      <button type="button" className={button("key", "lg", "w-full")} onClick={onCancel}>
        Cancel
      </button>
    </CardPage>
  );
}

export function DeviceReview({
  clientName,
  email,
  userCode,
  scopes,
  selected,
  error,
  busy,
  onToggle,
  onApprove,
  onDeny,
  onCancel,
}: {
  clientName: string;
  email: string;
  userCode: string;
  scopes: DeviceScopeChoice[];
  selected: readonly string[];
  error: string | null;
  busy: boolean;
  onToggle: (name: string, checked: boolean) => void;
  onApprove: () => void;
  onDeny: () => void;
  onCancel: () => void;
}) {
  const required = scopes.filter((scope) => !scope.optional);
  const optional = scopes.filter((scope) => scope.optional);
  const account = email || "your account";
  return (
    <CardPage
      title="Approve this device"
      lead={`${clientName} is asking to sign in as ${account}.`}
    >
      <p className="text-[15px] text-muted">
        Code <span className="font-mono text-ink">{userCode}</span>
      </p>
      {required.length > 0 && (
        <ul className="grid gap-2 text-[15px]">
          {required.map((scope) => (
            <li key={scope.name}>
              <span className="text-ink">{scope.label}</span>
              {scope.description && <span className="mt-1 block text-muted">{scope.description}</span>}
            </li>
          ))}
        </ul>
      )}
      {optional.map((scope) => (
        <label key={scope.name} className="flex items-start gap-3 text-[15px]">
          <input
            type="checkbox"
            className="mt-1"
            checked={selected.includes(scope.name)}
            data-testid={scope.name === "token_vault" ? "auth-device-token-vault" : undefined}
            disabled={busy}
            onChange={(event) => onToggle(scope.name, event.target.checked)}
          />
          <span>
            <span className="text-ink">{scope.label}</span>
            {scope.description && <span className="mt-1 block text-muted">{scope.description}</span>}
          </span>
        </label>
      ))}
      {error && <FormError>{error}</FormError>}
      <div className="grid gap-2">
        <button
          type="button"
          data-testid="auth-device-approve"
          className={button("main", "lg", "w-full")}
          disabled={busy}
          onClick={onApprove}
        >
          {busy ? "Working…" : "Approve"}
        </button>
        <button
          type="button"
          data-testid="auth-device-deny"
          className={button("key", "lg", "w-full")}
          disabled={busy}
          onClick={onDeny}
        >
          Deny
        </button>
        <button type="button" className={button("soft", "lg", "w-full")} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </CardPage>
  );
}

export function DeviceDone({ status }: { status: "approved" | "denied" }) {
  const approved = status === "approved";
  return (
    <CardPage
      title={approved ? "Device approved" : "Device denied"}
      lead={approved ? "You can return to your terminal." : "Nothing was approved. You can return to your terminal."}
    >
      <p data-testid="auth-device-done" className="text-[15px] text-muted">
        {approved ? "The sign-in in your terminal can finish now." : "The terminal will stop waiting for approval."}
      </p>
    </CardPage>
  );
}

export function DeviceCodeNote({ userCode, children }: { userCode: string; children?: ReactNode }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-[15px] text-muted">
      Approving
      <span data-testid="auth-device-user-code" className="font-mono text-ink">
        {userCode}
      </span>
      {children}
    </p>
  );
}
