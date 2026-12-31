import { useState } from "react";

import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/fields";
import { saveOrganization } from "@/data/organization.functions";
import { isEmail } from "@/lib/account";
import { useBusy } from "@/lib/use-busy";
import { useAct } from "@/lib/use-shell";
import { addressProblem } from "@/lib/webhooks";

type Details = { name: string; email: string; website: string };

export function OrganizationDetails({ saved }: { saved: Details }) {
  const act = useAct();
  const [busy, run] = useBusy();
  const [edits, setEdits] = useState<Partial<Details>>({});
  const form = { ...saved, ...edits };
  const set = (change: Partial<Details>) => setEdits((now) => ({ ...now, ...change }));
  const [name, email, website] = [form.name.trim(), form.email.trim(), form.website.trim()];

  const changed = form.name !== saved.name || form.email !== saved.email || form.website !== saved.website;
  const problems = {
    name: !name && "The organization needs a name.",
    // An organization starts without one, which mustn't stop the other fields from being saved.
    email: !!email && !isEmail(email) && "That doesn't look like an email address.",
    website:
      !!website &&
      addressProblem(website) &&
      "Use a full address, like https://company.com. You can also leave it empty.",
  };
  const wrong = Object.values(problems).some(Boolean);
  const save = async () => {
    const done = await act(() => saveOrganization({ data: { name, email, website } }), {
      done: "Organization saved",
    });
    if (done !== false) setEdits({});
  };
  return (
    <form
      className="card"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !wrong) void run(save);
      }}
    >
      <TextField
        label="Name"
        value={form.name}
        onChange={(value) => set({ name: value })}
        error={problems.name}
      />
      <div className="pair">
        <TextField
          label="Contact email"
          type="email"
          value={form.email}
          onChange={(value) => set({ email: value })}
          error={problems.email}
        />
        <TextField
          label="Website"
          type="url"
          value={form.website}
          onChange={(value) => set({ website: value })}
          error={problems.website}
        />
      </div>
      <div className="card-foot">
        {changed && (
          <Button look="ghost" onClick={() => setEdits({})}>
            Discard
          </Button>
        )}
        <Button type="submit" look="main" disabled={!changed || wrong} busy={busy && "Saving…"}>
          Save
        </Button>
      </div>
    </form>
  );
}
