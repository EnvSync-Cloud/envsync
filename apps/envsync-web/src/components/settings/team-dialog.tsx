import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/check";
import { Colors } from "@/components/ui/colors";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { Avatar } from "@/components/ui/marks";
import { Pick } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { saveTeam, type Staff } from "@/data/people.functions";
import { leavesNoAdmin, NO_ADMIN, roleOptions, type Team } from "@/lib/roles";
import { useAct } from "@/lib/use-shell";

import { useKept } from "./use-kept";

const COLORS = [
  ["#8b5cf6", "Purple"],
  ["#06b6d4", "Cyan"],
  ["#22c55e", "Green"],
  ["#f59e0b", "Amber"],
  ["#ef4444", "Red"],
] as const;

type TeamDialogProps = {
  open: boolean;
  /** The one being changed, or null for a new one. */
  editing: Team | null;
  staff: Staff;
  onClose: () => void;
  onDelete: (team: Team) => void;
};

export function TeamDialog({ open, editing, staff, onClose, onDelete }: TeamDialogProps) {
  const act = useAct();
  const team = useKept(open, editing);
  const { form, set, tried, setTried } = useForm(open, () => ({
    name: editing?.name ?? "",
    description: editing?.description ?? "",
    color: editing?.color ?? (COLORS[0][0] as string),
    role: editing?.roleId ?? "none",
    members: editing?.members ?? [],
  }));
  const name = form.name.trim();
  const roleId = form.role === "none" ? null : form.role;
  const next = { roleId, members: form.members };
  const refused =
    open &&
    editing !== null &&
    leavesNoAdmin({ ...staff, teams: staff.teams.map((one) => (one.id === editing.id ? { ...one, ...next } : one)) });

  const save = async () => {
    setTried(true);
    if (!name) return false;
    const data = {
      ...next,
      name,
      description: form.description.trim(),
      color: form.color,
      before: team ?? undefined,
    };
    const done = `${name} ${team ? "saved" : "created"}`;
    return (await act(() => saveTeam({ data }), { done })) !== false;
  };
  const toggle = (id: string, on: boolean) =>
    set({ members: on ? [...form.members, id] : form.members.filter((one) => one !== id) });

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={team ? `Edit ${team.name}` : "New team"}
      submit={team ? "Save" : "Create team"}
      blocked={refused}
      secondary={
        team && (
          <Button
            look="ghost"
            onClick={() => {
              onClose();
              onDelete(team);
            }}
          >
            Delete team
          </Button>
        )
      }
      onSubmit={save}
    >
      <TextField
        label="Name"
        autoFocus
        value={form.name}
        placeholder="Checkout"
        onChange={(value) => set({ name: value })}
        error={tried && !name && "Give the team a name."}
      />
      <TextField
        label="Description"
        value={form.description}
        onChange={(description) => set({ description })}
      />
      <div className="pair">
        <Field label="Color">
          <Colors options={COLORS} value={form.color} onPick={(color) => set({ color })} />
        </Field>
        <Field label="Team role">
          <Pick
            label="Team role"
            value={form.role}
            onPick={(role) => set({ role })}
            options={[{ value: "none", label: "None" }, ...roleOptions(staff.roles)]}
          />
        </Field>
      </div>
      {refused && (
        <p className="field-error" role="alert">
          {NO_ADMIN}
        </p>
      )}
      <Field label="Members" aside={form.members.length}>
        <div className="env-choices">
          {staff.users.map((user) => (
            <Choice
              key={user.id}
              checked={form.members.includes(user.id)}
              onChange={(on) => toggle(user.id, on)}
              mark={<Avatar name={user.name} picture={user.picture} size="small" />}
              label={user.name}
            />
          ))}
        </div>
      </Field>
    </FormDialog>
  );
}
