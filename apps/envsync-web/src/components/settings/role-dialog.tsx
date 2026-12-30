import { Choice } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { useForm } from "@/components/ui/quick-form";
import { saveRole, type Staff } from "@/data/people.functions";
import { ABILITY_GROUPS, type Ability, leavesNoAdmin, NO_ADMIN, type Role } from "@/lib/roles";
import { useAct } from "@/lib/use-shell";

import { useKept } from "./use-kept";

type RoleDialogProps = {
  open: boolean;
  /** The one being looked at or changed, or null for a new one. */
  editing: Role | null;
  staff: Staff;
  onClose: () => void;
};

export function RoleDialog({ open, editing, staff, onClose }: RoleDialogProps) {
  const act = useAct();
  const role = useKept(open, editing);
  const { form, set, tried, setTried } = useForm(open, () => ({
    name: editing?.name ?? "",
    abilities: editing?.abilities ?? (["view"] as Ability[]),
  }));
  const fixed = !!role?.builtIn;
  const everything = fixed || form.abilities.includes("admin");
  const name = form.name.trim();
  const refused =
    open &&
    editing !== null &&
    leavesNoAdmin({
      ...staff,
      roles: staff.roles.map((one) => (one.id === editing.id ? { ...one, abilities: form.abilities } : one)),
    });

  const save = async () => {
    setTried(true);
    if (!name || !form.abilities.length) return false;
    const data = { id: role?.id, name, abilities: form.abilities };
    return (await act(() => saveRole({ data }), { done: `${name} ${role ? "saved" : "created"}` })) !== false;
  };
  const toggle = (ability: Ability, on: boolean) =>
    set({ abilities: on ? [...form.abilities, ability] : form.abilities.filter((one) => one !== ability) });

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={role ? role.name : "New role"}
      note={fixed && "This role is built in and covers everything, so it can't be changed."}
      submit={fixed ? undefined : role ? "Save" : "Create role"}
      secondary={fixed && <span />}
      blocked={refused}
      onSubmit={save}
    >
      {!fixed && (
        <TextField
          label="Name"
          autoFocus
          value={form.name}
          placeholder="Release manager"
          onChange={(value) => set({ name: value })}
          error={tried && !name && "Give the role a name."}
        />
      )}
      {ABILITY_GROUPS.map((group) => (
        <Field key={group.name} label={group.name}>
          <div className="env-choices">
            {group.items.map(([ability, label, hint]) => {
              const covered = fixed || (ability !== "admin" && everything);
              return (
                <Choice
                  key={ability}
                  checked={covered || form.abilities.includes(ability)}
                  disabled={covered}
                  onChange={(on) => toggle(ability, on)}
                  label={label}
                  hint={hint}
                />
              );
            })}
          </div>
        </Field>
      ))}
      {refused && (
        <p className="field-error" role="alert">
          {NO_ADMIN}
        </p>
      )}
      {tried && !form.abilities.length && (
        <p className="field-error" role="alert">
          Pick at least one thing it can do.
        </p>
      )}
    </FormDialog>
  );
}
