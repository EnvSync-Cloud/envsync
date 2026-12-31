import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { QuickForm, required } from "@/components/ui/quick-form";
import { Section } from "@/components/ui/states";
import { toast } from "@/components/ui/toast";
import { deletePasskey, type Passkey, renamePasskey } from "@/data/account.functions";
import { formatDay, useHydrated } from "@/lib/format";
import { useAct } from "@/lib/use-shell";

import { createPasskey } from "./create-passkey";
import { Line } from "./signing-in";
import { useKept } from "./use-kept";

const checkName = required<{ name: string }>("name", "Give it a name.");

export function Passkeys({ passkeys }: { passkeys: Passkey[] }) {
  const act = useAct();
  const hydrated = useHydrated();
  const [ask, question] = useAsk();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Passkey | null>(null);
  const renamed = useKept(renaming !== null, renaming);

  const add = async (name: string) => {
    const made = await act(() => createPasskey(name));
    if (made) toast.success("Passkey added");
    return made;
  };
  const remove = ({ id, name }: Passkey) =>
    ask({
      title: `Remove ${name}?`,
      action: "Remove passkey",
      body: "You can't sign in with it anymore. It may still show on your device until you delete it there.",
      run: async () => (await act(() => deletePasskey({ data: id }), { done: `${name} removed` })) !== false,
    });

  return (
    <Section
      title="Passkeys"
      note="Sign in with your fingerprint, face or a security key instead of a password."
      actions={
        <Button icon="Plus" onClick={() => setAdding(true)}>
          Add passkey
        </Button>
      }
    >
      <div className="lines">
        {passkeys.map((passkey) => (
          <Line
            key={passkey.id}
            icon="Key"
            name={passkey.name}
            about={
              <>
                Added {formatDay(passkey.createdAt, hydrated)}. Last used: <Time at={passkey.lastUsed} />
              </>
            }
          >
            <Menu
              label={`More for ${passkey.name}`}
              acts={[
                { label: "Rename", icon: "Edit", run: () => setRenaming(passkey) },
                { label: "Remove", icon: "Trash", danger: true, run: () => remove(passkey) },
              ]}
            />
          </Line>
        ))}
        {passkeys.length === 0 && <p className="dim">No passkeys yet.</p>}
      </div>
      <QuickForm
        open={adding}
        onClose={() => setAdding(false)}
        title="Add a passkey"
        note="Your browser asks where to keep it."
        submit="Continue"
        start={() => ({ name: "" })}
        fields={[{ id: "name", label: "Name", placeholder: "Work laptop", check: checkName }]}
        onSave={({ name }) => add(name.trim())}
      />
      <QuickForm
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title={`Rename ${renamed?.name}`}
        submit="Save"
        start={() => ({ name: renaming?.name ?? "" })}
        fields={[{ id: "name", label: "Name", check: checkName }]}
        onSave={async ({ name }) =>
          !!renamed &&
          (await act(() => renamePasskey({ data: { id: renamed.id, name: name.trim() } }), {
            done: "Passkey renamed",
          })) !== false
        }
      />
      {question}
    </Section>
  );
}
