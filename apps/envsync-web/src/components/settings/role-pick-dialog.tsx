import { FormDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/fields";
import { Pick } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { setRole, type Staff } from "@/data/people.functions";
import { leavesNoAdmin, NO_ADMIN, roleOptions } from "@/lib/roles";
import { useAct } from "@/lib/use-shell";

import { useKept } from "./use-kept";

/** A member, or an invitation that is still waiting. */
export type RoleHolder = { id: string; name: string; roleId: string; invited: boolean };

type RolePickDialogProps = { holder: RoleHolder | null; staff: Staff; onClose: () => void };

export function RolePickDialog({ holder, staff, onClose }: RolePickDialogProps) {
  const open = holder !== null;
  const shown = useKept(open, holder);
  const act = useAct();
  const { form, set } = useForm(open, () => ({ role: holder?.roleId ?? "" }));
  const users = staff.users.map((user) => (user.id === holder?.id ? { ...user, roleId: form.role } : user));
  const refused = open && !holder.invited && leavesNoAdmin({ ...staff, users });
  const save = async () => {
    if (!shown) return;
    const data = { id: shown.id, roleId: form.role, invited: shown.invited };
    return (await act(() => setRole({ data }), { done: "Role saved" })) !== false;
  };
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={`Role for ${shown?.name}`}
      submit="Save"
      blocked={refused}
      onSubmit={save}
    >
      <Field label="Role" error={refused && NO_ADMIN}>
        <Pick
          label="Role"
          value={form.role}
          onPick={(role) => set({ role })}
          options={roleOptions(staff.roles)}
        />
      </Field>
    </FormDialog>
  );
}
