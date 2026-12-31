import { useState } from "react";

import { Button } from "@/components/ui/button";
import { TextArea } from "@/components/ui/fields";
import type { Environment } from "@/data/session.functions";
import { valueProblem } from "@/lib/keys";
import { useBusy } from "@/lib/use-busy";

type EditValueProps = {
  env: Environment;
  /** The value now, or null when only the project's owner can open it. */
  before: string | null;
  onSave: (value: string) => Promise<unknown>;
  onCancel: () => void;
};

const focus = (field: HTMLTextAreaElement | null) => field?.focus();

export function EditValue({ env, before, onSave, onCancel }: EditValueProps) {
  const [value, setValue] = useState(before ?? "");
  const [busy, run] = useBusy();
  const untouched = value === (before ?? "");
  const problem = untouched ? null : valueProblem(value);
  const save = () => {
    if (!untouched && !problem) void run(() => onSave(value));
  };
  return (
    <form
      className="edit"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save();
      }}
    >
      <TextArea
        label={`${before === null ? "New value" : "Value"} in ${env.name}`}
        className="input hdx-mask"
        mono
        ref={focus}
        value={value}
        rows={3}
        onChange={setValue}
        error={problem}
        hint={env.isProtected && "Protected, so this opens a change request."}
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className="card-foot">
        <Button look="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button look="main" type="submit" disabled={untouched || !!problem} busy={busy && "Saving…"} keys="mod+enter">
          {env.isProtected ? "Request change" : "Save"}
        </Button>
      </div>
    </form>
  );
}
