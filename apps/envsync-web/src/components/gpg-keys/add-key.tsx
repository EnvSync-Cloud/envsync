import { FormDialog } from "@/components/ui/dialog";
import { Choice } from "@/components/ui/check";
import { Field, TextArea, TextField } from "@/components/ui/fields";
import { Pick } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { generateGpgKey, type GpgAlgorithm, importGpgKey } from "@/data/gpg-keys.functions";
import { useAct } from "@/lib/use-shell";

import { ALGORITHMS } from "./words";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LASTS = [
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "730", label: "2 years" },
  { value: "never", label: "Never" },
];

type Props = { open: boolean; onClose: () => void };

export function GenerateKey({ open, onClose, hasDefault }: Props & { hasDefault: boolean }) {
  const act = useAct();
  const { form, set, tried, setTried } = useForm(open, () => ({
    name: "",
    email: "",
    algorithm: "ecc-curve25519" as GpgAlgorithm,
    days: "365",
    isDefault: !hasDefault,
  }));
  const noName = !form.name.trim();
  const badEmail = !EMAIL.test(form.email.trim());
  const submit = async () => {
    setTried(true);
    if (noName || badEmail) return false;
    const { name, email, algorithm, days, isDefault } = form;
    const made = await act(
      () =>
        generateGpgKey({
          data: {
            name: name.trim(),
            email: email.trim(),
            algorithm,
            days: days === "never" ? null : Number(days),
            isDefault,
          },
        }),
      { done: "Key generated", description: "EnvSync keeps the private half." },
    );
    return made !== false;
  };
  return (
    <FormDialog open={open} onClose={onClose} title="Generate GPG key" submit="Generate" onSubmit={submit}>
      <TextField
        label="Name"
        autoFocus
        value={form.name}
        onChange={(name) => set({ name })}
        error={tried && noName && "Give the key a name."}
      />
      <TextField
        label="Email"
        type="email"
        value={form.email}
        onChange={(email) => set({ email })}
        error={tried && badEmail && "That doesn't look like an email address."}
      />
      <div className="pair">
        <Field label="Algorithm">
          <Pick
            label="Algorithm"
            value={form.algorithm}
            onPick={(algorithm) => set({ algorithm })}
            options={ALGORITHMS}
          />
        </Field>
        <Field label="Expires after">
          <Pick label="Expires after" value={form.days} onPick={(days) => set({ days })} options={LASTS} />
        </Field>
      </div>
      {hasDefault && (
        <Choice
          as="switch"
          checked={form.isDefault}
          onChange={(isDefault) => set({ isDefault })}
          label="Make it the default"
          hint="It takes the place of the key that is the default now."
        />
      )}
    </FormDialog>
  );
}

export function ImportKey({ open, onClose }: Props) {
  const act = useAct();
  const { form, set, tried, setTried } = useForm(open, () => ({
    name: "",
    publicKey: "",
    privateKey: "",
    passphrase: "",
  }));
  const missing = {
    name: !form.name.trim() && "Give the key a name.",
    publicKey: !form.publicKey.trim() && "Paste the public key.",
    privateKey: !form.privateKey.trim() && "Paste the private key.",
  };
  const submit = async () => {
    setTried(true);
    if (Object.values(missing).some(Boolean)) return false;
    const name = form.name.trim();
    return (await act(() => importGpgKey({ data: { ...form, name } }), { done: `${name} imported` })) !== false;
  };
  return (
    <FormDialog open={open} onClose={onClose} title="Import a key" submit="Import" onSubmit={submit}>
      <TextField
        label="Name"
        autoFocus
        value={form.name}
        onChange={(name) => set({ name })}
        error={tried && missing.name}
      />
      <TextArea
        label="Public key"
        mono
        rows={5}
        value={form.publicKey}
        onChange={(publicKey) => set({ publicKey })}
        error={tried && missing.publicKey}
        placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----"
      />
      <TextArea
        label="Private key"
        mono
        rows={3}
        className="hdx-mask"
        value={form.privateKey}
        onChange={(privateKey) => set({ privateKey })}
        error={tried && missing.privateKey}
        hint="EnvSync signs with it. It is stored encrypted, and nobody can read it back."
      />
      {form.privateKey.trim() && (
        <TextField
          label="Passphrase"
          type="password"
          autoComplete="new-password"
          value={form.passphrase}
          onChange={(passphrase) => set({ passphrase })}
          hint="Only if the private key has one."
        />
      )}
    </FormDialog>
  );
}
