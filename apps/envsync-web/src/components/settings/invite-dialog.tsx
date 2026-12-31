import { PlanNote } from "@/components/plan-note";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { Pick } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { type Invite, inviteUser, type Staff } from "@/data/people.functions";
import { isEmail } from "@/lib/account";
import { roleOptions } from "@/lib/roles";
import { useAct, usePlanLimit, useShell } from "@/lib/use-shell";

type InviteDialogProps = {
  open: boolean;
  staff: Staff;
  invites: Invite[];
  onClose: () => void;
  onSent: () => void;
};

export function InviteDialog({ open, staff: { users, roles }, invites, onClose, onSent }: InviteDialogProps) {
  const { org } = useShell();
  const act = useAct();
  const { full } = usePlanLimit("people");
  const { form, set, tried, setTried } = useForm(open, () => ({
    email: "",
    role: (roles.find((role) => role.name === "Developer") ?? roles.at(-1))?.id ?? "",
  }));
  const email = form.email.trim().toLowerCase();
  const problem = () => {
    if (!isEmail(email)) return "That doesn't look like an email address.";
    if (users.some((user) => user.email.toLowerCase() === email)) return "They are already a member.";
    const waiting = invites.some((invite) => !invite.accepted && invite.email.toLowerCase() === email);
    return waiting && "They already have an invitation.";
  };
  const send = async () => {
    setTried(true);
    if (problem()) return false;
    const sent = await act(() => inviteUser({ data: { email, roleId: form.role } }), {
      done: `Invitation sent to ${email}`,
    });
    if (sent === false) return false;
    onSent();
  };
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={`Invite someone to ${org.name}`}
      note="They get an email with a link."
      submit="Send invitation"
      blocked={full}
      onSubmit={send}
    >
      <PlanNote of="people" />
      <TextField
        label="Email"
        type="email"
        inputMode="email"
        autoFocus
        value={form.email}
        placeholder="name@company.example"
        onChange={(value) => set({ email: value })}
        error={tried && problem()}
      />
      <Field label="Role">
        <Pick label="Role" value={form.role} onPick={(role) => set({ role })} options={roleOptions(roles)} />
      </Field>
    </FormDialog>
  );
}
