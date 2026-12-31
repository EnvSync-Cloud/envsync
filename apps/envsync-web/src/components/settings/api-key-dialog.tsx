import { PlanNote } from "@/components/plan-note";
import { FormDialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/fields";
import { useForm } from "@/components/ui/quick-form";
import { Note } from "@/components/ui/states";
import { type ApiKey, createApiKey, updateApiKey } from "@/data/api-keys.functions";
import { useAct, usePlanLimit } from "@/lib/use-shell";

import { useKept } from "./use-kept";

type ApiKeyDialogProps = {
  open: boolean;
  /** The one being renamed, or null for a new one. */
  editing: ApiKey | null;
  onClose: () => void;
  onCreated: (key: string) => void;
};

export function ApiKeyDialog({ open, editing, onClose, onCreated }: ApiKeyDialogProps) {
  const act = useAct();
  const old = useKept(open, editing);
  const { full } = usePlanLimit("apiKeys");
  const { form, set, tried, setTried } = useForm(open, () => ({ name: editing?.name ?? "" }));
  const name = form.name.trim();
  const save = async () => {
    setTried(true);
    if (!name) return false;
    if (old) return (await act(() => updateApiKey({ data: { id: old.id, name } }))) !== false;
    const key = await act(() => createApiKey({ data: name }));
    if (key === false) return false;
    onCreated(key);
  };
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={old ? `Rename ${old.name}` : "Create API key"}
      submit={old ? "Save" : "Create key"}
      blocked={!old && full}
      onSubmit={save}
    >
      {!old && <PlanNote of="apiKeys" />}
      <TextField
        label="Name"
        autoFocus
        value={form.name}
        placeholder="Nightly backup"
        onChange={(value) => set({ name: value })}
        error={tried && !name && "Say what will use it."}
      />
      {!old && (
        <Note icon="Key">
          It can do everything you can, and it works until someone turns it off or deletes it.
        </Note>
      )}
    </FormDialog>
  );
}
